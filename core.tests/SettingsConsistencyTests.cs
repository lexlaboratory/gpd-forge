using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Xunit;

namespace GpdForge.Core.Tests;

public sealed class SettingsConsistencyTests(DaemonUnderTest daemon) : IClassFixture<DaemonUnderTest>
{
    [Theory]
    [InlineData("fan.json")]
    [InlineData("power-source.json")]
    public async Task Locked_destination_rejects_entire_import_before_enabling_other_settings(string destination)
    {
        var client = daemon.Client;
        var old = await client.GetFromJsonAsync<JsonElement>("/settings/export");
        var enabled = old.GetProperty("powerSource").GetProperty("enabled").GetBoolean();
        var before = old.GetProperty("modePresets").GetProperty("windows");
        using var handle = File.Open(Path.Combine(daemon.DataDirectory, destination), FileMode.OpenOrCreate,
            FileAccess.ReadWrite, FileShare.None);
        var response = await client.PostAsJsonAsync("/settings/import", new {
            modePresets = new { windows = new { stapmW = 19, fastW = 19, slowW = 19, tctlC = 85 } },
            powerSource = new { enabled = !enabled },
            fanMode = "Quiet"
        });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        var after = await client.GetFromJsonAsync<JsonElement>("/settings/export");
        Assert.Equal(before.GetRawText(), after.GetProperty("modePresets").GetProperty("windows").GetRawText());
        Assert.Equal(enabled, after.GetProperty("powerSource").GetProperty("enabled").GetBoolean());
        var info = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(info.TryGetProperty("applied", out _));
        Assert.Equal(destination == "fan.json" ? "fanMode" : "powerSource", info.GetProperty("failed").GetString());
    }
}
