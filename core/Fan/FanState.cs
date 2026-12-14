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

    // Acquire the game override lock before the state lock (as Apply/Restore do).
    // Persist first so a failed write never leaves a rejected curve active.
    public bool Save(FanRequest request, FanPreferenceStore store, FanOverride game, out bool changed)
    {
        lock (game.Sync)
        lock (_gate)
        {
            changed = false;
            var next = new FanPreference(request.Mode ?? _current.Mode,
                Math.Clamp(request.ManualDuty ?? _current.ManualDuty, 0, 255),
                request.Curve ?? _current.Curve);
            if (!FanControlPolicy.IsValidMode(next.Mode) || next.Curve?.IsValid() == false ||
                (next.Mode == "Custom" && next.Curve is null)) return false;
            var saved = request.Mode is null ? next with { Mode = game.PersistableMode(this) } : next;
            store.Write(saved);
            if (request.Mode is not null) game.Release();
            changed = next.Mode != _current.Mode ||
                (next.Mode == "Manual" && next.ManualDuty != _current.ManualDuty) ||
                (next.Mode == "Custom" && next.Curve != _current.Curve);
            _current = next;
            return true;
        }
    }
}
