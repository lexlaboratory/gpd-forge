// GPD Forge — bounded, typed view of the independent user-session recorder. GPL-3.0-or-later.
using System.Text.Json;

namespace GpdForge.Api;

internal sealed record DoctorSample(DateTimeOffset At, long? AgeMs, double? CpuC, double? GpuC,
    double? Watts, double? Rpm, double? VoltageMv, double? BatteryPct, bool? Ac, double? Tdp);
internal sealed record DoctorIncident(long RecordId, int Id, DateTimeOffset At, DoctorSample[] Before);
internal sealed record RecorderWindow(DoctorSample[] Samples, DoctorIncident[] Incidents,
    bool EventsReadable, int IntervalSeconds);

internal sealed record DoctorReport(string State, DoctorSample[] Samples, DoctorIncident[] Incidents,
    bool EventsReadable, int? IntervalSeconds)
{
    private static DoctorReport Empty(string state) => new(state, [], [], false, null);

    private static bool Valid(DoctorSample[] samples) =>
        samples.All(s => s is not null && s.At != default)
        && samples.Zip(samples.Skip(1)).All(pair => pair.First.At <= pair.Second.At);

    public static DoctorReport Read(string directory, DateTimeOffset now)
    {
        // The service can be elevated. Never accept a path from a client or return arbitrary JSON.
        var path = Path.Combine(directory, "doctor.json");
        try
        {
            if (!File.Exists(path)) return Empty("missing");
            if (File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint)) return Empty("invalid");
            using var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
            if (stream.Length > 256 * 1024) return Empty("invalid");
            var window = JsonSerializer.Deserialize<RecorderWindow>(stream, JsonSerializerOptions.Web);
            if (window is not { Samples.Length: > 0 and <= 24, Incidents.Length: <= 16, IntervalSeconds: >= 5 and <= 3600 }
                || !Valid(window.Samples)
                || window.Incidents.Any(i => i is not { Id: 41 or 6008 or 1001, Before.Length: <= 6 }
                    || i.RecordId <= 0 || i.At == default || !Valid(i.Before) || i.Before.Any(s => s.At >= i.At)))
                return Empty("invalid");
            var age = (now - window.Samples[^1].At).TotalSeconds;
            return new(age >= 0 && age <= 3 * window.IntervalSeconds ? "live" : "stale",
                window.Samples, window.Incidents, window.EventsReadable, window.IntervalSeconds);
        }
        catch (JsonException) { return Empty("invalid"); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return Empty("unreadable"); }
    }
}
