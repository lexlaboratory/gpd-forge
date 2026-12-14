using GpdForge.Guardian;
using GpdForge.Telemetry;

namespace GpdForge.Alerts;

/// <summary>Live observations only. Acknowledgement, retention and restart cannot replay a condition.</summary>
internal sealed class GuardianEpisodes(IAlertClock clock)
{
    private readonly Dictionary<string, ActiveAlert> active = new();

    private bool monitoring;

    public (bool Monitoring, ActiveAlert[] Active) Snapshot()
    {
        lock (active) return (monitoring, active.Values.ToArray());
    }

    private ActiveAlert Seen(string key, AlertSeverity severity)
    {
        var now = clock.UtcNow;
        return active[key] = active.TryGetValue(key, out var previous)
            ? previous with { Severity = severity, LastSeenUtc = now, Count = previous.Count + 1 }
            : new ActiveAlert(key, severity, now, now, 1, Guid.NewGuid());
    }

    public Guid? Observe(GuardianDecision decision, GuardianConfig config, double? evaluatedTempC,
        TelemetrySnapshot sample, out Guid? recoveredThermal)
    {
        lock (active)
        {
            recoveredThermal = null;
            monitoring = config.Enabled;
            if (!monitoring)
            {
                active.Clear();
                return null;
            }
            if (decision.ThrottleToW is null) active.Remove("control");
            // A pending configuration change can skip evaluation for one tick.
            if (decision.Kind is null && decision.ClearThrottle) return null;

            if (evaluatedTempC is double temp)
            {
                active.Remove("sensor");
                if (decision.Kind is GuardianKind.ThermalCritical or GuardianKind.ThermalThrottle)
                    Seen("thermal", decision.Kind == GuardianKind.ThermalCritical ? AlertSeverity.Critica : AlertSeverity.Aviso);
                else if (temp <= config.TempThrottleC - config.ClearHysteresisC)
                {
                    if (active.Remove("thermal", out var closed)) recoveredThermal = closed.EpisodeId;
                }
                else if (active.ContainsKey("thermal")) Seen("thermal", AlertSeverity.Aviso);
            }
            else Seen("sensor", AlertSeverity.Aviso);

            // Thermal decisions take priority in the evaluator. Battery can coexist with them.
            if (!sample.AcUnknown)
            {
                if (sample.AcConnected) active.Remove("battery");
                else if (sample.BatteryPct is int pct)
                {
                    if (pct <= config.BatteryCriticalPct) Seen("battery", AlertSeverity.Critica);
                    else if (pct <= config.BatteryLowPct) Seen("battery", AlertSeverity.Aviso);
                    else active.Remove("battery");
                }
            }

            return decision.Kind switch
            {
                GuardianKind.ThermalCritical or GuardianKind.ThermalThrottle => active["thermal"].EpisodeId,
                GuardianKind.ThrottleCleared => recoveredThermal,
                GuardianKind.TemperatureUnreadable => active["sensor"].EpisodeId,
                GuardianKind.BatteryLow or GuardianKind.BatteryCritical => active.GetValueOrDefault("battery")?.EpisodeId,
                _ => null
            };
        }
    }

    public Guid? Verification(bool verified, AlertSeverity severity)
    {
        lock (active)
        {
            if (!verified) return Seen("control", severity).EpisodeId;
            active.Remove("control");
            return null;
        }
    }
}
