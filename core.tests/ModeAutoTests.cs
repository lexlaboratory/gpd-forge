// GPD Forge — Auto vs a mode the user picked, over the API. GPL-3.0-or-later.
//
// 2026-10-10 on this device: the user picked windows (12 W); auto-profiles later switched to gaming at
// 25 W because Orca came to the front, and the UI kept saying "Manual: Windows" — its Auto switch lived
// only in the browser, and in manual it stopped asking the daemon. Auto is the daemon's now, GET /mode
// reports it, and says which rule chose the mode when one did.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GpdForge.Api;
using GpdForge.Profiles;
using Xunit;

namespace GpdForge.Core.Tests;

public class ModeViewTests
{
    private static readonly Guid RuleId = Guid.NewGuid();

    private static AppRuleMatch Match(string mode, Guid? ruleId) =>
        new(ruleId, ruleId is null ? null : "orca", mode, "Orca", true, DateTimeOffset.UnixEpoch);

    [Fact]
    public void A_rule_that_switched_the_mode_is_named()
    {
        var mode = new ModeState();
        mode.SwitchAutomatically("gaming");

        var view = ModeView.From(mode, Match("gaming", RuleId));

        Assert.Equal("gaming", view.Active);
        Assert.True(view.Auto);
        Assert.Equal(new ModeDecision(RuleId, "orca", "Orca"), view.DecidedBy);
    }

    [Fact]
    public void A_mode_the_user_picked_names_no_rule()
    {
        var mode = new ModeState { Active = "gaming" };
        Assert.Null(ModeView.From(mode, Match("gaming", RuleId)).DecidedBy);
    }

    [Fact]
    public void A_rule_that_wants_another_mode_did_not_choose_this_one()
    {
        var mode = new ModeState();
        mode.SwitchAutomatically("windows");
        Assert.Null(ModeView.From(mode, Match("gaming", RuleId)).DecidedBy);
    }

    [Fact]
    public void The_power_default_is_not_a_rule()
    {
        var mode = new ModeState();
        mode.SwitchAutomatically("windows");
        Assert.Null(ModeView.From(mode, Match("windows", ruleId: null)).DecidedBy);
    }

    [Fact]
    public void With_auto_off_no_rule_decides()
    {
        var mode = new ModeState();
        mode.SwitchAutomatically("gaming");
        mode.SetAuto(false);

        var view = ModeView.From(mode, Match("gaming", RuleId));

        Assert.False(view.Auto);
        Assert.Null(view.DecidedBy);
    }
}

[Collection(DaemonCollection.Name)]
public sealed class ModeAutoEndpointTests(DaemonUnderTest daemon)
{
    private async Task<JsonElement> PostOkAsync(string route, object body)
    {
        var res = await daemon.Client.PostAsJsonAsync(route, body);
        var text = await res.Content.ReadAsStringAsync();
        Assert.True(res.IsSuccessStatusCode, $"POST {route} returned {(int)res.StatusCode}: {text}");
        return JsonDocument.Parse(text).RootElement.Clone();
    }

    private async Task<JsonElement> GetModeAsync() =>
        JsonDocument.Parse(await daemon.Client.GetStringAsync("/mode")).RootElement.Clone();

    [Fact]
    public async Task Automatic_selection_cannot_be_enabled_by_legacy_clients()
    {
        Assert.False((await GetModeAsync()).GetProperty("auto").GetBoolean());
        await PostOkAsync("/mode", new { name = ModeCatalogue.Windows });
        var result = await daemon.Client.PostAsJsonAsync("/mode/auto", new { enabled = true });
        Assert.Equal(HttpStatusCode.BadRequest, result.StatusCode);
        var picked = await GetModeAsync();
        Assert.Equal(ModeCatalogue.Windows, picked.GetProperty("active").GetString());
        Assert.False(picked.GetProperty("auto").GetBoolean());
        Assert.Equal(JsonValueKind.Null, picked.GetProperty("decidedBy").ValueKind);
        await PostOkAsync("/mode/auto", new { enabled = false });
    }

    [Fact]
    public async Task A_power_source_rule_is_independent_of_auto_and_validated_on_import()
    {
        var original = await daemon.Client.GetFromJsonAsync<JsonElement>("/power-source");
        try
        {
            var enabled = await PostOkAsync("/power-source", new { enabled = true, onAcMode = "gaming" });
            Assert.True(enabled.GetProperty("enabled").GetBoolean());
            Assert.Equal("gaming", enabled.GetProperty("onAcMode").GetString());
            Assert.False((await GetModeAsync()).GetProperty("auto").GetBoolean());
            var bad = new { enabled = false, onBatteryMode = "missing" };
            var post = await daemon.Client.PostAsJsonAsync("/power-source", bad);
            var import = await daemon.Client.PostAsJsonAsync("/settings/import", new { powerSource = bad });
            Assert.Equal(HttpStatusCode.BadRequest, post.StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, import.StatusCode);
            var unchanged = await daemon.Client.GetFromJsonAsync<JsonElement>("/power-source");
            Assert.True(unchanged.GetProperty("enabled").GetBoolean());
        }
        finally { await PostOkAsync("/power-source", original); }
    }

    [Fact]
    public async Task Auto_takes_a_boolean()
    {
        Assert.True(daemon.Started, $"Daemon did not start: {daemon.StartupLog}");
        var res = await daemon.Client.PostAsJsonAsync("/mode/auto", new { });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
    }
}
