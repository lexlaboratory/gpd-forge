// GPD Forge — manual power control against an isolated, hardware-disabled daemon. GPL-3.0-or-later.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GpdForge.Api;
using GpdForge.History;
using GpdForge.Profiles;
using Xunit;

namespace GpdForge.Core.Tests;

// A private daemon keeps this class's file failures, agent reports and tuner out of the shared tests.
public sealed class ManualPowerApiTests(DaemonUnderTest daemon) : IClassFixture<DaemonUnderTest>
{
    private Task<JsonElement> Get(string route) => daemon.Client.GetFromJsonAsync<JsonElement>(route);

    private async Task<JsonElement> Post(string route, object payload)
    {
        using var response = await daemon.Client.PostAsJsonAsync(route, payload);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    [Fact]
    public async Task A_partial_preset_cannot_replace_a_complete_one_by_mistake()
    {
        var before = (await Get("/profiles")).GetProperty("gaming");
        var partial = new { stapmW = 23 };
        var direct = await daemon.Client.PostAsJsonAsync("/profiles/gaming", partial);
        var import = await daemon.Client.PostAsJsonAsync("/settings/import", new { modePresets = new { gaming = partial } });
        Assert.Equal(HttpStatusCode.BadRequest, direct.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, import.StatusCode);
        Assert.Equal(before.GetRawText(), (await Get("/profiles")).GetProperty("gaming").GetRawText());
    }

    [Fact]
    public async Task Saving_power_preferences_does_not_switch_the_active_mode()
    {
        var before = await Get("/mode");
        await Post("/guardian", new { enabled = true, autoThrottle = true });
        await Post("/settings/import", new
        {
            guardian = new { batteryLowPct = 18, batteryCriticalPct = 9 },
            autoFps = new { enabled = false, targetFps = 45 },
            fanMode = "Auto",
            powerSource = new { enabled = false, onAcMode = "GAMING", onBatteryMode = "battery" },
        });
        var saved = await Get("/settings/export");
        var source = saved.GetProperty("powerSource");
        Assert.Equal("gaming", source.GetProperty("onAcMode").GetString());
        Assert.Equal("battery", source.GetProperty("onBatteryMode").GetString());
        Assert.False(source.GetProperty("enabled").GetBoolean());
        Assert.Equal(new PowerSourceConfig(false, "battery", "gaming"),
            new PowerSourceState(daemon.DataDirectory).Config);
        Assert.Equal(18, saved.GetProperty("guardian").GetProperty("batteryLowPct").GetInt32());
        Assert.False(saved.GetProperty("autoFps").GetProperty("enabled").GetBoolean());
        Assert.Equal(before.GetRawText(), (await Get("/mode")).GetRawText());
    }

    [Fact]
    public async Task An_unwritable_power_source_store_keeps_the_previous_choice()
    {
        string path = Path.Combine(daemon.DataDirectory, "power-source.json");
        var original = await Post("/power-source", new { enabled = false, onAcMode = "gaming" });
        var previousLow = (await Get("/guardian")).GetProperty("batteryLowPct").GetInt32();
        using (File.Open(path, FileMode.Open, FileAccess.Read, FileShare.None))
        {
            var edit = new { enabled = true, onAcMode = "ai" };
            var direct = await daemon.Client.PostAsJsonAsync("/power-source", edit);
            var import = await daemon.Client.PostAsJsonAsync("/settings/import",
                new { powerSource = edit, guardian = new { batteryLowPct = previousLow + 1 } });
            Assert.Equal(HttpStatusCode.ServiceUnavailable, direct.StatusCode);
            Assert.Equal(HttpStatusCode.ServiceUnavailable, import.StatusCode);
        }
        Assert.Equal(original.GetRawText(), (await Get("/power-source")).GetRawText());
        Assert.Equal(previousLow, (await Get("/guardian")).GetProperty("batteryLowPct").GetInt32());
        Assert.Equal(original.Deserialize<PowerSourceConfig>(JsonSerializerOptions.Web),
            new PowerSourceState(daemon.DataDirectory).Config);
        Assert.Empty(Directory.GetFiles(daemon.DataDirectory, "power-source.json.tmp-*"));
    }

    [Fact]
    public async Task Driver_caps_are_explicit_requests_and_do_not_start_the_governor()
    {
        var cap = new { supported = true, enabled = false, min = 30, max = 90 };
        await Post("/gpu/state", new
        {
            available = true, status = "Ready", settings = new { frameRateTargetControl = cap },
        });
        Assert.True((await Get("/gpu")).GetProperty("available").GetBoolean());
        var invalid = await daemon.Client.PostAsJsonAsync("/gpu/frame-cap", new { fps = 23 });
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        var response = await Post("/gpu/frame-cap", new { fps = 58 });
        Assert.False(response.GetProperty("applied").GetBoolean());
        Assert.True(response.GetProperty("pending").GetBoolean());
        Assert.Equal(58, (await Get("/gpu/desired")).GetProperty("frameCapFps").GetInt32());
        Assert.False((await Get("/auto-fps")).GetProperty("enabled").GetBoolean());
    }

    [Fact]
    public async Task Driver_image_requests_are_range_checked_and_remain_pending_until_reported()
    {
        await Post("/gpu/state", new { available = true, status = "Ready", settings = new { } });
        var unsupported = await daemon.Client.PostAsJsonAsync("/gpu/image", new { rsr = true });
        Assert.Equal(HttpStatusCode.Conflict, unsupported.StatusCode);
        var ris = await daemon.Client.PostAsJsonAsync("/gpu/image", new { ris = true });
        Assert.Equal(HttpStatusCode.Conflict, ris.StatusCode);
        var feature = new { supported = true, enabled = false, min = 15, max = 85, value = 60 };
        await Post("/gpu/state", new
        {
            available = true, status = "Ready",
            settings = new { imageSharpening = feature, radeonSuperResolution = feature },
        });
        foreach (object edit in new object[] { new { }, new { rsrSharpness = 14 }, new { risSharpness = 86 } })
            Assert.Equal(HttpStatusCode.BadRequest, (await daemon.Client.PostAsJsonAsync("/gpu/image", edit)).StatusCode);
        var request = await Post("/gpu/image", new { rsr = true, rsrSharpness = 35, ris = false });
        Assert.True(request.GetProperty("pending").GetBoolean());
        Assert.False(request.GetProperty("applied").GetBoolean());
        var image = (await Get("/gpu/desired")).GetProperty("image");
        Assert.Equal(35, image.GetProperty("rsrSharpness").GetInt32());
        Assert.False(image.GetProperty("ris").GetBoolean());
        var observed = (await Get("/gpu")).GetProperty("settings").GetProperty("superResolution");
        Assert.Equal(60, observed.GetProperty("value").GetInt32());
        Assert.False(observed.GetProperty("enabled").GetBoolean());
    }

    [Fact]
    public async Task Only_the_agent_can_confirm_the_driver_is_usable()
    {
        await Post("/gpu/state", new { available = false, status = "NotInstalled" });
        foreach (var route in new[] { "/gpu/frame-cap", "/gpu/image" })
        {
            var refused = await daemon.Client.PostAsJsonAsync(route, new { fps = 50, ris = true });
            Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
            var state = await refused.Content.ReadFromJsonAsync<JsonElement>();
            Assert.False(state.GetProperty("pending").GetBoolean());
        }
        await Post("/gpu/state", new
        {
            available = true, status = "Ready", settings = new { frameRateTargetControl = new { supported = false } },
        });
        var unsupported = await daemon.Client.PostAsJsonAsync("/gpu/frame-cap", new { fps = 50 });
        Assert.Equal(HttpStatusCode.Conflict, unsupported.StatusCode);
    }

    [Fact]
    public async Task Charge_guard_clamps_settings_and_never_claims_to_stop_charging()
    {
        var applied = await Post("/battery/charge-guard", new
        {
            enabled = true, highSocPct = 120, alertAfterHours = 0, coolWhileCharging = false, coolToW = 2,
        });
        Assert.Equal(100, applied.GetProperty("highSocPct").GetInt32());
        Assert.Equal(0.25, applied.GetProperty("alertAfterHours").GetDouble());
        Assert.Equal(8, applied.GetProperty("coolToW").GetInt32());
        var status = await Get("/battery/charge-guard");
        Assert.False(status.GetProperty("canStopCharging").GetBoolean());
        var budget = await Get("/battery/budget?game=syntheticGame");
        Assert.Equal(JsonValueKind.Null, budget.GetProperty("game").ValueKind);
    }

    [Fact]
    public async Task Alert_acknowledgement_and_removal_only_change_the_selected_row()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await daemon.Client.GetAsync("/alerts?limit=0")).StatusCode);
        var unread = (await Get("/alerts?unreadOnly=true")).GetProperty("alerts");
        var id = unread[0].GetProperty("id").GetGuid();
        var ack = await Post($"/alerts/{id}/ack", new { });
        Assert.True(ack.GetProperty("acknowledged").GetBoolean());
        Assert.Equal(HttpStatusCode.NotFound, (await daemon.Client.PostAsync($"/alerts/{id}/ack", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await daemon.Client.DeleteAsync($"/alerts/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await daemon.Client.DeleteAsync($"/alerts/{id}")).StatusCode);
        Assert.NotEmpty((await Get("/alerts?unreadOnly=true")).GetProperty("alerts").EnumerateArray());
    }

    [Fact]
    public async Task History_download_includes_verification_even_when_there_are_no_samples()
    {
        using var response = await daemon.Client.GetAsync("/history/export.csv");
        response.EnsureSuccessStatusCode();
        Assert.Equal("text/csv", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal("gpd-forge-telemetry.csv", response.Content.Headers.ContentDisposition?.FileName?.Trim('"'));
        Assert.StartsWith(CsvExport.Header, await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Advisory_controls_cannot_report_a_firmware_write_with_the_gate_closed()
    {
        foreach (var (route, body) in new (string, object)[]
        {
            ("/ai/vram", new { requestedMb = 4096 }),
            ("/battery/charge-limit", new { percent = 80 }),
            ("/undervolt", new { coCount = 0 }),
            ("/display/tablet", new { enable = false }),
            ("/display/keyboard-backlight", new { }),
            ("/led", new { mode = "Solid", color = "#ABCDEF" }),
        })
        {
            var response = await Post(route, body);
            Assert.False(response.GetProperty("applied").GetBoolean(), route);
            Assert.False(string.IsNullOrWhiteSpace(response.GetProperty("advisory").GetString()));
        }
    }

    [Fact]
    public async Task Invalid_commands_are_rejected_before_they_can_change_the_system()
    {
        foreach (var (route, body) in new (string, object)[]
        {
            ("/jobs", new { cmd = " " }),
            ("/fan", new { mode = "bogus" }),
            ("/freezer/freeze", new { name = " " }),
            ("/freezer/thaw", new { name = "" }),
            ("/led", new { mode = "bogus" }),
            ("/led", new { mode = "Solid", color = "bad" }),
            ("/standby/hibernate", new { }),
            ("/standby/hibernate", new { onAcSeconds = -1 }),
            ("/advisor/apply", new { id = "unknown" }),
            ("/advisor/dismiss", new { id = "unknown" }),
            ("/settings/import", new { modePresets = new { gaming = (object?)null } }),
        })
        {
            var response = await daemon.Client.PostAsJsonAsync(route, body);
            Assert.True(response.StatusCode == HttpStatusCode.BadRequest, route);
        }
        Assert.Empty((await Get("/jobs")).EnumerateArray());
    }

    [Fact]
    public async Task Missing_sessions_and_rules_return_not_found()
    {
        var id = Guid.NewGuid();
        Assert.Equal(HttpStatusCode.NotFound, (await daemon.Client.GetAsync($"/sessions/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await daemon.Client.DeleteAsync($"/sessions/{id}")).StatusCode);
        var move = await daemon.Client.PostAsJsonAsync($"/app-rules/{id}/move", new { delta = 1 });
        Assert.Equal(HttpStatusCode.NotFound, move.StatusCode);
        var edit = await daemon.Client.PutAsJsonAsync($"/app-rules/{id}", new { match = "missing", mode = "gaming" });
        Assert.Equal(HttpStatusCode.NotFound, edit.StatusCode);
    }

    [Fact]
    public async Task A_deliberate_sweep_cannot_silently_undo_a_new_manual_write()
    {
        var invalid = await daemon.Client.PostAsJsonAsync("/tuner/start", new { goal = "random" });
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        var sweep = await Post("/tuner/start", new { goal = "BestEfficiency", minW = 8, maxW = 10 });
        Assert.True(sweep.GetProperty("running").GetBoolean());
        var blocked = await daemon.Client.PostAsJsonAsync("/tdp", new { stapmW = 16 });
        Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
        var body = await blocked.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("tdp_protected", body.GetProperty("error").GetProperty("code").GetString());
        Assert.Equal(JsonValueKind.Null, (await Get("/tdp")).GetProperty("manualStapmW").ValueKind);
    }
}
