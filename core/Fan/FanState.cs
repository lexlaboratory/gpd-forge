// GPD Forge — publish the mode, duty and curve as one coherent snapshot. GPL-3.0-or-later.
using GpdForge.Fan;

namespace GpdForge.Api;

public sealed class FanState
{
    private readonly Lock _gate = new();
    private FanPreference _current = FanPreference.Default;
    public FanPreference Snapshot { get { lock (_gate) return _current; } }
    public string Mode
    {
        get => Snapshot.Mode;
        set { lock (_gate) _current = _current with { Mode = value }; }
    }
    public int ManualDuty
    {
        get => Snapshot.ManualDuty;
        set { lock (_gate) _current = _current with { ManualDuty = value }; }
    }
    public FanState() { }
    public FanState(FanPreference initial) => _current = initial;

    // Keep a worker readback paired with the exact immutable preference used to issue it.
    // Value equality would mistake A -> B -> A for the same request.
    internal void RecordIfCurrent(FanPreference issued, FanControlState? control, FanControlSnapshot result)
    {
        lock (_gate)
            if (ReferenceEquals(_current, issued)) control?.Record(result);
    }

    internal (FanPreference Preference, FanControlSnapshot Status) Read(FanControlState control)
    {
        lock (_gate) return (_current, control.Snapshot);
    }

    // Only preference writers take game.Sync. Never hold the fan loop's snapshot lock over
    // disk I/O. The last accepted curve remains available throughout a slow or failed save.
    internal bool Save(FanRequest request, Action<FanPreference> persist, FanOverride game, FanControlState control)
    {
        lock (game.Sync)
        {
            var current = Snapshot;
            var next = new FanPreference(request.Mode ?? current.Mode,
                Math.Clamp(request.ManualDuty ?? current.ManualDuty, 0, 255),
                request.Curve ?? current.Curve);
            if (!FanControlPolicy.IsValidMode(next.Mode) || next.Curve?.IsValid() == false ||
                (next.Mode == "Custom" && next.Curve is null)) return false;
            var saved = request.Mode is null ? next with { Mode = game.PersistableMode(this) } : next;
            persist(saved);
            if (request.Mode is not null) game.Release();
            lock (_gate)
            {
                bool changed = next.Mode != _current.Mode ||
                    (next.Mode == "Manual" && next.ManualDuty != _current.ManualDuty) ||
                    (next.Mode == "Custom" && next.Curve != _current.Curve);
                if (changed)
                    control.Record(new FanControlSnapshot(
                        next.Mode == "Manual" ? Math.Clamp(next.ManualDuty, GpdFanController.MinManualDuty, 255) : null,
                        control.Snapshot.ObservedDuty, null, null, null, next.Mode));
                if (next != _current) _current = next;
            }
            return true;
        }
    }
}
