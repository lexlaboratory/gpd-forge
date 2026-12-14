using System.Net.Http.Json;
using System.Text.Json;
using Xunit;

namespace GpdForge.Core.Tests;

public sealed class DoctorTests(DaemonUnderTest daemon) : IClassFixture<DaemonUnderTest>
{
    [Fact]
    public async Task Doctor_reports_fresh_stale_missing_and_corrupt_records_without_exposing_raw_files()
    {
        string file = Path.Combine(daemon.DataDirectory, "doctor.json");
        async Task<JsonElement> Read() => await daemon.Client.GetFromJsonAsync<JsonElement>("/doctor");
        Assert.Equal("missing", (await Read()).GetProperty("state").GetString());
        foreach (var bad in new[] { "{", "{}", "null", new string('x', 262145),
            """{"samples":[{"at":"2026-01-01T01:00:00Z"},{"at":"2026-01-01T00:00:00Z"}],"incidents":[],"intervalSeconds":5}""",
            """{"samples":[{"at":"2026-01-01T01:00:00Z"}],"incidents":[{"id":41,"recordId":-1,"before":[]}],"intervalSeconds":5}""",
            """{"samples":[null],"incidents":[],"intervalSeconds":5}""" })
        {
            await File.WriteAllTextAsync(file, bad);
            Assert.Equal("invalid", (await Read()).GetProperty("state").GetString());
        }
        foreach (int age in new[] { 1, 90, -90 })
        {
            var now = DateTimeOffset.UtcNow;
            await File.WriteAllTextAsync(file, JsonSerializer.Serialize(new {
                samples = new[] {new {at = now.AddSeconds(-age), voltageMv = 12300, privateField = "discard"}},
                incidents = new[] {new {recordId = 42, id = 41, at = now, before = Array.Empty<object>()}},
                intervalSeconds = 5, eventsReadable = true
            }));
            var report = await Read();
            Assert.Equal(age == 1 ? "live" : "stale", report.GetProperty("state").GetString());
            Assert.DoesNotContain("discard", report.GetRawText());
            Assert.Equal(12300, report.GetProperty("samples")[0].GetProperty("voltageMv").GetInt32());
            Assert.Equal(41, report.GetProperty("incidents")[0].GetProperty("id").GetInt32());
        }
    }
}
