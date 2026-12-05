package ota

// Device update statuses reported by the tablet list (platform android).
const (
	StatusUpToDate   = "up_to_date"
	StatusBehind     = "behind"
	StatusNeedsAPK   = "needs_apk"
	StatusUnreported = "unreported"
)

// DeviceStatus says where a tablet stands against the newest bundle for its own APK build.
// latest maps native version code to that code's newest release. latestVersion is that release's
// version, or nil for needs_apk or when the tablet's code has no release. Stale reports (R1) are the
// caller's call.
//   - unreported: the code is unknown, or the version is unknown (checked after needs_apk).
//   - needs_apk: a higher code has a release, even when the tablet's own code has an older one
//     (owner 2026-12-05: such a tablet is never counted as up to date).
//   - behind: Decide would offer the tablet a bundle.
//   - up_to_date: everything else (including a version Decide cannot parse, like 4 parts).
func DeviceStatus(v ReportedVersion, latest map[int]Release) (status string, latestVersion *string) {
	if v.NativeVersionCode == nil {
		return StatusUnreported, nil
	}
	code := *v.NativeVersionCode
	for c := range latest {
		if c > code {
			return StatusNeedsAPK, nil
		}
	}
	rel, ok := latest[code]
	if v.AppVersion == nil {
		if !ok {
			return StatusUnreported, nil
		}
		version := rel.Version
		return StatusUnreported, &version
	}
	if !ok {
		return StatusUpToDate, nil
	}
	version := rel.Version
	if Decide(&rel, *v.AppVersion, "").URL != "" {
		return StatusBehind, &version
	}
	return StatusUpToDate, &version
}
