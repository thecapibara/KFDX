/// Apply Linux Wayland / WebKitGTK / GStreamer / Skia workarounds before starting Tauri.
pub fn apply_webkit_workarounds() {
    #[cfg(target_os = "linux")]
    {
        // 0. Raise soft open-file-descriptor limit (`RLIMIT_NOFILE`) from the default 1024 to 65536.
        #[repr(C)]
        #[derive(Copy, Clone)]
        struct RLimit {
            rlim_cur: u64,
            rlim_max: u64,
        }
        const RLIMIT_NOFILE: i32 = 7;
        extern "C" {
            fn getrlimit(resource: i32, rlim: *mut RLimit) -> i32;
            fn setrlimit(resource: i32, rlim: *const RLimit) -> i32;
        }
        unsafe {
            let mut rlim = RLimit {
                rlim_cur: 0,
                rlim_max: 0,
            };
            if getrlimit(RLIMIT_NOFILE, &mut rlim) == 0 && rlim.rlim_cur < 65536 {
                let target = rlim.rlim_max.min(65536).max(rlim.rlim_cur);
                if target > rlim.rlim_cur {
                    rlim.rlim_cur = target;
                    let _ = setrlimit(RLIMIT_NOFILE, &rlim);
                }
            }
        }

        // 1. Disable WebKitGTK Bubblewrap sandbox only inside AppImage / FUSE mount namespaces.
        let is_appimage = std::env::var_os("APPIMAGE").is_some();
        if is_appimage && std::env::var_os("WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS").is_none() {
            unsafe {
                std::env::set_var("WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS", "1");
            }
        }

        // 2. Disable WebKitGTK DMA-BUF hardware renderer ONLY on proprietary NVIDIA drivers.
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            let is_nvidia = std::path::Path::new("/dev/nvidia0").exists()
                || std::path::Path::new("/dev/nvidiactl").exists()
                || std::path::Path::new("/proc/driver/nvidia").exists();
            if is_nvidia {
                unsafe {
                    std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
                }
            }
        }

        // On Linux Wayland (e.g. Intel Iris Xe `i915`), force SHM frame transport and disable GBM pools.
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            if std::env::var_os("WEBKIT_DMABUF_RENDERER_FORCE_SHM").is_none() {
                unsafe {
                    std::env::set_var("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1");
                }
            }
            if std::env::var_os("WEBKIT_DMABUF_RENDERER_DISABLE_GBM").is_none() {
                unsafe {
                    std::env::set_var("WEBKIT_DMABUF_RENDERER_DISABLE_GBM", "1");
                }
            }
            if std::env::var_os("WEBKIT_WEBGL_DISABLE_GBM").is_none() {
                unsafe {
                    std::env::set_var("WEBKIT_WEBGL_DISABLE_GBM", "1");
                }
            }
        }

        // 3. Prioritize openh264dec with avdec_h264 fallback over buggy VA-API surface pools.
        if std::env::var_os("GST_PLUGIN_FEATURE_RANK").is_none() {
            unsafe {
                std::env::set_var(
                    "GST_PLUGIN_FEATURE_RANK",
                    "vah264dec:NONE,vah265dec:NONE,vaav1dec:NONE,qsvh264dec:NONE,msdkh264dec:NONE,openh264dec:MAX,avdec_h264:MARGINAL",
                );
            }
        }

        if std::env::var_os("WEBKIT_GST_DMABUF_SINK_DISABLED").is_none() {
            unsafe {
                std::env::set_var("WEBKIT_GST_DMABUF_SINK_DISABLED", "1");
            }
        }
        if std::env::var_os("WEBKIT_GST_DISABLE_GL_SINK").is_none() {
            unsafe {
                std::env::set_var("WEBKIT_GST_DISABLE_GL_SINK", "1");
            }
        }

        // 4. Enable Skia CPU tile rendering under SHM frame transport.
        if std::env::var_os("WEBKIT_SKIA_ENABLE_CPU_RENDERING").is_none() {
            unsafe {
                std::env::set_var("WEBKIT_SKIA_ENABLE_CPU_RENDERING", "1");
            }
        }
        if std::env::var_os("WEBKIT_SKIA_CPU_PAINTING_THREADS").is_none() {
            let cores = std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(4);
            let skia_threads = (cores / 2).clamp(2, 6);
            unsafe {
                std::env::set_var("WEBKIT_SKIA_CPU_PAINTING_THREADS", skia_threads.to_string());
            }
        }
    }
}
