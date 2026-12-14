// GPD Forge — battery-side measurements and Windows USB accessory hints. GPL-3.0-or-later.
using System.Management;

namespace GpdForge.Power;

public sealed record PowerInput(bool? Charging, double? ChargeW, double? RemainingWh,
    bool? DockHint, bool? TypeCHint, DateTimeOffset? SampledAt)
{
    public static readonly PowerInput Unknown = new(null, null, null, null, null, null);

    public static PowerInput From(bool? charging, uint? chargeMw, uint? capacityMWh,
        IEnumerable<string>? accessories, DateTimeOffset sampledAt)
    {
        static bool Contains(string value, string substring) =>
            value.Contains(substring, StringComparison.OrdinalIgnoreCase);
        // PnP device names are evidence of a peripheral, never of the power path or negotiated PD watts.
        return new PowerInput(charging,
            charging is true && chargeMw is > 0 and < uint.MaxValue ? chargeMw / 1000d : null,
            capacityMWh is < uint.MaxValue ? capacityMWh / 1000d : null,
            accessories?.Any(s => Contains(s, "dock") || Contains(s, "estación de acoplamiento")),
            accessories?.Any(s => Contains(s, "usb-c") || Contains(s, "type-c") || Contains(s, "usb c ")),
            sampledAt);
    }
}

public sealed class PowerInputMonitor(Func<PowerInput> sample)
{
    private readonly Lock _gate = new();
    private Task<PowerInput>? _pending;
    private long _started;

    // One outstanding read at most, even if a WMI provider hangs after the caller times out.
    public async Task<PowerInput> ReadAsync(CancellationToken ct)
    {
        Task<PowerInput> task;
        lock (_gate)
        {
            long now = Environment.TickCount64;
            if (_pending is null || (_pending.IsCompleted && now - _started >= 15_000))
            {
                _started = now;
                _pending = Task.Run(sample);
            }
            task = _pending;
        }
        try { return await task.WaitAsync(TimeSpan.FromSeconds(2), ct); }
        catch (TimeoutException) { return PowerInput.Unknown; }
    }

    internal readonly record struct BatteryRow(bool? Active, bool? Charging, uint? Rate, uint? Capacity);

    internal static BatteryRow SelectBattery(IEnumerable<BatteryRow> rows) =>
        rows.FirstOrDefault(row => row.Active == true);

    private static IEnumerable<BatteryRow> ReadBatteries()
    {
        using var reader = new ManagementObjectSearcher(@"root\WMI",
            "SELECT Active, Charging, ChargeRate, RemainingCapacity FROM BatteryStatus");
        using var rows = reader.Get();
        foreach (ManagementObject row in rows)
        {
            using (row)
                yield return new BatteryRow(row["Active"] as bool?, row["Charging"] as bool?,
                    row["ChargeRate"] as uint?, row["RemainingCapacity"] as uint?);
        }
    }

    public static PowerInput ReadWindows()
    {
        if (!OperatingSystem.IsWindows()) return PowerInput.Unknown;
        var sampledAt = DateTimeOffset.UtcNow;
        BatteryRow battery = default;
        try { battery = SelectBattery(ReadBatteries()); }
        catch (Exception) { /* Optional battery fields can be missing. */ }
        List<string>? devices = null;
        try
        {
            using var reader = new ManagementObjectSearcher(
                "SELECT Name FROM Win32_PnPEntity WHERE ConfigManagerErrorCode = 0 AND PNPDeviceID LIKE 'USB%'");
            using var rows = reader.Get();
            var names = new List<string>();
            foreach (ManagementObject row in rows)
                using (row) { if (row["Name"] is string name) names.Add(name); }
            devices = names;
        }
        catch (Exception) { /* PnP can be unavailable independently of the battery. */ }
        return PowerInput.From(battery.Charging, battery.Rate, battery.Capacity, devices, sampledAt);
    }
}
