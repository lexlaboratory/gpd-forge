// GPD Forge — custom curves, incident protection and power input. GPL-3.0-or-later.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GpdForge.Fan;
using GpdForge.Guardian;
using GpdForge.Power;
using GpdForge.Telemetry;
using Xunit;

namespace GpdForge.Core.Tests;

public sealed class CustomCoolingTests(DaemonUnderTest daemon) : IClassFixture<DaemonUnderTest>
{
    private static readonly CustomFanCurve Curve = new(20, 40, 60, 85, 95);

    [Fact]
    public void Applied_curve_is_smoothed_but_critical_heat_takes_priority()
    {
        var policy = new FanTickPolicy();
        Assert.Equal(153, policy.Next("Custom", 100, 70, 0, custom: Curve).Duty);
        Assert.Equal(153, policy.Next("Custom", 100, 68, 1, custom: Curve).Duty);
        Assert.Equal(255, policy.Next("Custom", 100, 96, 2, custom: Curve).Duty);
        Assert.Equal(255, policy.Next("Custom", 100, 52, 3, custom: Curve).Duty);
        Assert.Equal(FanCommand.Auto, policy.Next("Custom", 100, null, 7, custom: Curve));
        Assert.Equal(FanCommand.Auto, policy.Next("Custom", 100, 66, 8));
        Assert.Equal(FanCommand.Auto, policy.Next("Custom", 100, 66, 9, custom: Curve with { P80 = 45 }));
        var thermal = new TelemetrySnapshot(96, 0, 0, 0, 0, 0, 0, 0, 65, 0, true, true);
        var config = new GuardianConfig();
        var decision = GuardianEvaluator.Evaluate(thermal, config, null);
        Assert.Equal(config.ThrottleFloorW, decision.ThrottleToW);
        Assert.Equal(GuardianKind.ThermalCritical, decision.Kind);
        Assert.Equal(config.ThrottleFloorW, GuardianEvaluator.Evaluate(
            thermal with { CpuTempC = null }, config, decision.ThrottleToW).ThrottleToW);
    }

    [Fact]
    public void All_authorable_curves_have_a_fixed_thermal_floor()
    {
        Assert.True(Curve.IsValid());
        Assert.False((Curve with { P40 = 15 }).IsValid());
        Assert.False((Curve with { P55 = 28 }).IsValid());
        Assert.False((Curve with { P70 = 51 }).IsValid());
        Assert.False((Curve with { P80 = 74 }).IsValid());
        Assert.False((Curve with { P85 = 92 }).IsValid());
        Assert.False((Curve with { P85 = 101 }).IsValid());
        Assert.False((Curve with { P40 = 55 }).IsValid());
        Assert.False((Curve with { P80 = 98 }).IsValid());
        Assert.Equal(255, FanCurve.Interpolate(90, Curve.Points));
        Assert.Equal(51, FanCurve.Interpolate(15, Curve.Points));
        Assert.Equal(102, FanCurve.Interpolate(55, Curve.Points));
    }

    [Fact]
    public async Task Api_rejects_an_invalid_curve_without_changing_the_preference()
    {
        var client = daemon.Client;
        using var missing = await client.PostAsJsonAsync("/fan", new { mode = "Custom" });
        Assert.Equal(HttpStatusCode.BadRequest, missing.StatusCode);
        using var valid = await client.PostAsJsonAsync("/fan", new { mode = "Custom", curve = Curve });
        valid.EnsureSuccessStatusCode();
        var saved = await valid.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Custom", saved.GetProperty("mode").GetString());
        Assert.Equal(Curve, saved.GetProperty("curve").Deserialize<CustomFanCurve>(JsonSerializerOptions.Web));
        using var invalid = await client.PostAsJsonAsync("/fan", new { mode = "Custom", curve = Curve with { P85 = 80 } });
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        using var mixed = await client.PostAsJsonAsync("/fan", new { mode = "Manual", curve = Curve });
        Assert.Equal(HttpStatusCode.BadRequest, mixed.StatusCode);
        using var imported = await client.PostAsJsonAsync("/settings/import", new { fanMode = "Custom", fanCurve = Curve with { P40 = 3 } });
        Assert.Equal(HttpStatusCode.BadRequest, imported.StatusCode);
        var snapshot = await client.GetFromJsonAsync<JsonElement>("/settings/export");
        Assert.Equal(Curve, snapshot.GetProperty("fanCurve").Deserialize<CustomFanCurve>(JsonSerializerOptions.Web));
        var fan = await client.GetFromJsonAsync<JsonElement>("/fan");
        Assert.Equal("Custom", fan.GetProperty("mode").GetString());
        Assert.Equal(Curve, fan.GetProperty("curve").Deserialize<CustomFanCurve>(JsonSerializerOptions.Web));
        using var restore = await client.PostAsJsonAsync("/settings/import", new { fanMode = "Custom", fanCurve = Curve with { P40 = 33 } });
        restore.EnsureSuccessStatusCode();
        fan = await client.GetFromJsonAsync<JsonElement>("/fan");
        Assert.Equal(33, fan.GetProperty("curve").GetProperty("p40").GetInt32());
    }

    [Fact]
    public void Saved_curves_are_reloaded_but_corrupt_ones_hand_back_to_firmware()
    {
        using var temp = new TemporaryFolder();
        var store = new FanPreferenceStore(temp.Path);
        store.Write(new FanPreference("Custom", 89, Curve));
        Assert.Equal(Curve, new FanPreferenceStore(temp.Path).Read().Curve);
        File.WriteAllText(System.IO.Path.Combine(temp.Path, "fan.json"), """{"mode":"Custom","curve":{"p40":1}}""");
        Assert.Equal(FanPreference.Default, store.Read());
    }

    private sealed class TemporaryFolder : IDisposable
    {
        public string Path { get; } = Directory.CreateTempSubdirectory().FullName;
        public void Dispose() => Directory.Delete(Path, true);
    }
}
