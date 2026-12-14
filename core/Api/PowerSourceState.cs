// GPD Forge — explicit, independent AC and battery presets. GPL-3.0-or-later.
using System.Text.Json;
using GpdForge.Advisor;
using GpdForge.Profiles;

namespace GpdForge.Api;

public sealed class PowerSourceState
{
    private readonly Lock _gate = new();
    private readonly string? _path;
    private PowerSourceConfig _config = new();

    public PowerSourceState(string? directory = null, ILogger<PowerSourceState>? logger = null)
    {
        if (directory is null) return;
        _path = Path.Combine(directory, "power-source.json");
        if (!File.Exists(_path)) return;
        try
        {
            // The persisted file must be complete. Using defaults for a missing field in an
            // enabled file could silently select a different preset on the next transition.
            var saved = JsonSerializer.Deserialize<PowerSourceRequest>(File.ReadAllText(_path), JsonSerializerOptions.Web);
            if (saved is { Enabled: bool enabled } &&
                Canonical(enabled, saved.OnBatteryMode, saved.OnAcMode) is { } config) _config = config;
            else logger?.LogWarning("Ignoring invalid power source presets.");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            logger?.LogWarning(ex, "Cannot read power source presets. Switching is disabled.");
        }
    }

    public PowerSourceConfig Config { get { lock (_gate) return _config; } }

    private static PowerSourceConfig? Canonical(bool enabled, string? battery, string? ac) =>
        ModeCatalogue.Find(battery) is { } onBattery && ModeCatalogue.Find(ac) is { } onAc
            ? new PowerSourceConfig(enabled, onBattery.Id, onAc.Id) : null;

    // A concurrent partial update must not undo the other field, and a failed save must
    // leave both the running configuration and the last successful file untouched.
    public PowerSourceConfig Update(PowerSourceRequest request)
    {
        lock (_gate)
        {
            var next = Canonical(request.Enabled ?? _config.Enabled,
                request.OnBatteryMode ?? _config.OnBatteryMode, request.OnAcMode ?? _config.OnAcMode)
                ?? throw new ArgumentException("Unknown battery or AC preset.");
            if (_path is not null)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
                AtomicFile.Write(_path, JsonSerializer.Serialize(next, JsonSerializerOptions.Web));
            }
            return _config = next;
        }
    }
}
