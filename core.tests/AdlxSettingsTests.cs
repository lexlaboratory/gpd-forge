// GPD Forge — Radeon profile ordering and readback with an in-memory ADLX implementation. GPL-3.0-or-later.
using System.Reflection;
using System.Runtime.InteropServices;
using GpdForge.Gpu;
using Xunit;

namespace GpdForge.Core.Tests;

public sealed class AdlxSettingsTests
{
    // The production adapter reads function pointers from a table. Pin managed tables for the
    // duration of the test, with only managed callbacks. No AMD DLL is loaded or initialized.
    private sealed class Driver : IDisposable
    {
        private readonly List<GCHandle> _pins = [];
        private readonly List<Delegate> _callbacks = [];
        private readonly Dictionary<nint, nint[]> _tables = [];
        private readonly Dictionary<nint, string> _names = [];
        private readonly nint _list, _gpu, _services;
        public AdlxSettings Settings { get; }
        public List<string> Writes { get; } = [];
        public int Releases { get; private set; }
        public bool MissingGpu { get; set; }
        public bool MissingServices { get; set; }
        public bool Supported { get; set; } = true;
        public int EnableResult { get; set; }
        public int ValueResult { get; set; }

        public Driver()
        {
            var system = Table("system");
            _list = Table("list");
            _gpu = Table("gpu");
            _services = Table("services");
            Bind(system, 1, "OutPtrFn", (nint _, out nint p) => { p = _list; return 0; });
            Bind(system, 7, "OutPtrFn", (nint _, out nint p) => { p = MissingServices ? 0 : _services; return 0; });
            Bind(_list, 3, "OutUIntNoArgFn", (nint _) => 1u);
            Bind(_list, 5, "OutUIntNoArgFn", (nint _) => 3u);
            Bind(_list, 6, "OutUIntNoArgFn", (nint _) => 4u);
            Bind(_list, 11, "UIntArgOutPtrFn", (nint _, uint index, out nint p) =>
            {
                p = !MissingGpu && index == 3 ? _gpu : 0;
                return p == 0 ? 1 : 0;
            });

            Feature("antiLag", 3, toggle: 5);
            Feature("chill", 4, toggle: 8, value: 6);
            Feature("boost", 5, toggle: 7, value: 6);
            Feature("ris", 6, toggle: 7, value: 6, range: 5);
            Feature("frtc", 9, toggle: 7, value: 6, range: 5);
            Feature("rsr", 14, toggle: 5, value: 7, range: 6);
            Settings = new AdlxSettings(system);
        }

        private void Feature(string name, int slot, int toggle, int? value = null, int? range = null)
        {
            var feature = Table(name);
            if (name == "rsr")
                Bind(_services, slot, "OutPtrFn", (nint _, out nint p) => { p = feature; return 0; });
            else
                Bind(_services, slot, "GpuArgOutPtrFn", (nint _, nint gpu, out nint p) =>
                {
                    p = gpu == _gpu ? feature : 0;
                    return p == 0 ? 1 : 0;
                });
            Bind(feature, 3, "OutByteFn", (nint _, out byte b) => { b = Supported ? (byte)1 : (byte)0; return 0; });
            Bind(feature, 4, "OutByteFn", (nint _, out byte b) => { b = 1; return 0; });
            Bind(feature, toggle, "SetByteFn", (nint f, byte b) =>
            {
                Writes.Add($"{_names[f]}:{b}");
                return EnableResult;
            });
            if (value is int read)
                Bind(feature, read, "OutIntFn", (nint _, out int v) => { v = 60; return 0; });
            if (range is not int limits) return;
            Bind(feature, limits, "OutRangeFn", (nint _, out AdlxIntRange r) =>
            {
                r = new() { MinValue = 10, MaxValue = 90, Step = 1 };
                return 0;
            });
            Bind(feature, 8, "SetIntFn", (nint f, int v) =>
            {
                Writes.Add($"{_names[f]}={v}");
                return ValueResult;
            });
        }

        private nint Pin(nint[] data)
        {
            var pin = GCHandle.Alloc(data, GCHandleType.Pinned);
            _pins.Add(pin);
            return pin.AddrOfPinnedObject();
        }

        private nint Table(string name)
        {
            var slots = new nint[32];
            var instance = Pin([Pin(slots)]);
            _tables.Add(instance, slots);
            _names.Add(instance, name);
            if (name != "system")
                Bind(instance, 1, "ReleaseFn", (nint _) => ++Releases);
            return instance;
        }

        private void Bind(nint obj, int slot, string signature, Delegate handler)
        {
            // A managed callback round-trips as the original delegate type. Use the adapter's
            // exact delegate type so signature mismatches fail during construction.
            var type = typeof(AdlxSettings).GetNestedType(signature, BindingFlags.NonPublic)!;
            var callback = handler.Method.CreateDelegate(type, handler.Target);
            _callbacks.Add(callback);
            _tables[obj][slot] = Marshal.GetFunctionPointerForDelegate(callback);
        }

        public void Dispose()
        {
            foreach (var pin in _pins) pin.Free();
            GC.KeepAlive(_callbacks);
        }
    }

    [Fact]
    public void Readback_obeys_the_lists_start_index_and_releases_every_interface()
    {
        using var driver = new Driver();
        var s = driver.Settings.Read();
        Assert.Equal(new GpuFeatureState(true, true), s.AntiLag);
        Assert.Equal(new GpuFeatureState(true, true, 60), s.Chill);
        Assert.Equal(s.Chill, s.Boost);
        Assert.Equal(new GpuFeatureState(true, true, 60, 10, 90), s.RadeonSuperResolution);
        Assert.Equal(s.RadeonSuperResolution, s.ImageSharpening);
        Assert.Equal(s.RadeonSuperResolution, s.FrameRateTargetControl);
        Assert.Equal(5 * 4 + 2, driver.Releases);
        var steps = driver.Settings.Diagnose();
        Assert.Contains("GPU list -> size=1 begin=3 end=4", steps);
        Assert.Equal("AntiLag.IsSupported -> rc=0 supported=1", steps.Last());
        Assert.Equal(26, driver.Releases);
        Assert.Empty(driver.Writes);
    }

    [Fact]
    public void Chill_and_boost_are_disabled_before_enabling_the_conflicting_feature()
    {
        using var driver = new Driver();
        var quiet = driver.Settings.Apply(new GpuProfile("quiet", Chill: true));
        var fast = driver.Settings.Apply(new GpuProfile("fast", AntiLag: true, Boost: true));
        Assert.All(quiet.Values.Concat(fast.Values), Assert.True);
        Assert.Equal(new[] { "antiLag:0", "boost:0", "chill:1", "chill:0", "antiLag:1", "boost:1" },
            driver.Writes);
    }

    [Fact]
    public void Image_settings_toggle_the_right_features_before_writing_their_values()
    {
        using var driver = new Driver();
        var applied = driver.Settings.ApplyImage(new GpuImageRequest(true, 55, true, 45));
        Assert.All(applied.Values, result => Assert.True(result.Ok, result.Detail));
        Assert.Equal(new[] { "boost:0", "rsr:1", "rsr=55", "ris:1", "ris=45" }, driver.Writes);
    }

    [Fact]
    public void Frame_cap_separates_enable_errors_from_value_errors()
    {
        using var driver = new Driver();
        Assert.True(driver.Settings.SetFrameRateCap(55));
        Assert.True(driver.Settings.SetFrameRateCap(null));
        driver.EnableResult = 3;
        var denied = driver.Settings.SetFrameRateCapDetailed(40);
        Assert.False(denied.Ok);
        Assert.Contains("SetEnabled(true)", denied.Detail);
        driver.EnableResult = 0;
        driver.ValueResult = 6;
        var invalid = driver.Settings.SetFrameRateCapDetailed(15);
        Assert.False(invalid.Ok);
        Assert.Contains("SetFPS(15)", invalid.Detail);
        Assert.Equal(new[] { "frtc:1", "frtc=55", "frtc:0", "frtc:1", "frtc:1", "frtc=15" },
            driver.Writes);
    }

    [Fact]
    public void Missing_gpu_does_not_hide_the_system_wide_rsr_interface()
    {
        using var driver = new Driver { MissingGpu = true };
        var snapshot = driver.Settings.Read();
        Assert.Null(snapshot.FrameRateTargetControl);
        Assert.NotNull(snapshot.RadeonSuperResolution);
        Assert.Contains("ptr=null", driver.Settings.Diagnose().Last());
        driver.MissingServices = true;
        Assert.Null(driver.Settings.Read().RadeonSuperResolution);
        Assert.Single(driver.Settings.Diagnose());
        var refused = driver.Settings.ApplyImage(new GpuImageRequest(Ris: true));
        Assert.Contains("not obtainable", refused["ris"].Detail);
        Assert.Empty(driver.Writes);
    }

    [Fact]
    public void Unsupported_features_are_reported_and_never_written()
    {
        using var driver = new Driver { Supported = false };
        Assert.Equal(new GpuFeatureState(false, false), driver.Settings.Read().AntiLag);
        Assert.False(driver.Settings.SetFrameRateCap(60));
        Assert.All(driver.Settings.Apply(new GpuProfile("quiet", Chill: true)).Values, Assert.False);
        var refused = driver.Settings.ApplyImage(new GpuImageRequest(Ris: true));
        Assert.Contains("unsupported", refused["ris"].Detail);
        Assert.Empty(driver.Writes);
    }
}
