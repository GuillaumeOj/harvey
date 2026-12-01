// SPIKE(#26): replaced by #87.

//! `phys_footprint` of the current process (the value jetsam and `footprint` use).

/// Bytes of `phys_footprint` for this process, or 0 if the call fails.
#[cfg(target_os = "macos")]
pub(crate) fn phys_footprint_bytes() -> u64 {
    let mut info = std::mem::MaybeUninit::<libc::rusage_info_v0>::zeroed();
    // SAFETY: `info` is a valid, writable `rusage_info_v0`, which is what `RUSAGE_INFO_V0`
    // asks the kernel to fill; `proc_pid_rusage` takes it as an opaque `rusage_info_t *`.
    let rc = unsafe {
        libc::proc_pid_rusage(
            libc::getpid(),
            libc::RUSAGE_INFO_V0,
            info.as_mut_ptr().cast::<libc::rusage_info_t>(),
        )
    };
    if rc == 0 {
        // SAFETY: the call succeeded, so the kernel initialised the struct (it was also zeroed).
        unsafe { info.assume_init() }.ri_phys_footprint
    } else {
        0
    }
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn phys_footprint_bytes() -> u64 {
    0
}
