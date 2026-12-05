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
// version, or nil when the tablet's code has no release. Stale reports (R1) are the caller's call.
//   - needs_apk: the tablet's code has no release but a higher code does.
//   - unreported: the version or the code is unknown (checked right after needs_apk, before up_to_date).
//   - behind: Decide would offer the tablet a bundle.
//   - up_to_date: everything else (including a version Decide cannot parse, like 4 parts).
func DeviceStatus(v ReportedVersion, latest map[int]Release) (status string, latestVersion *string) {
	if v.NativeVersionCode == nil {
		return StatusUnreported, nil
	}
	code := *v.NativeVersionCode
	rel, ok := latest[code]
	if !ok {
		for c := range latest {
			if c > code {
				return StatusNeedsAPK, nil
			}
		}
		if v.AppVersion == nil {
			return StatusUnreported, nil
		}
		return StatusUpToDate, nil
	}
	version := rel.Version
	if v.AppVersion == nil {
		return StatusUnreported, &version
	}
	if Decide(&rel, *v.AppVersion, "").URL != "" {
		return StatusBehind, &version
	}
	return StatusUpToDate, &version
}
