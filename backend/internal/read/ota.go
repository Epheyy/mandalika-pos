package read

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/ota"
)

// LatestOtaRelease returns the most recently published release for platform
// that targets exactly the given APK versionCode, or (nil, nil) when none
// exists. Legacy rows (NULL native_version_code) never match.
func (r *Repo) LatestOtaRelease(ctx context.Context, platform string, nativeVersionCode int) (*ota.Release, error) {
	var rel ota.Release
	err := r.Pool.QueryRow(ctx,
		`SELECT platform, version, url, checksum, size, native_version_code
		   FROM ota_releases WHERE platform=$1 AND native_version_code=$2
		  ORDER BY created_at DESC LIMIT 1`, platform, nativeVersionCode).
		Scan(&rel.Platform, &rel.Version, &rel.URL, &rel.Checksum, &rel.Size, &rel.NativeVersionCode)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &rel, nil
}

// LatestOtaReleases returns, per native version code, the most recently published release for
// platform (same "newest by created_at" as LatestOtaRelease). Legacy rows (NULL code) are left out.
func (r *Repo) LatestOtaReleases(ctx context.Context, platform string) (map[int]ota.Release, error) {
	rows, err := r.Pool.Query(ctx,
		`SELECT DISTINCT ON (native_version_code) platform, version, url, checksum, size, native_version_code
		   FROM ota_releases WHERE platform=$1 AND native_version_code IS NOT NULL
		  ORDER BY native_version_code, created_at DESC`, platform)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int]ota.Release{}
	for rows.Next() {
		var rel ota.Release
		if err := rows.Scan(&rel.Platform, &rel.Version, &rel.URL, &rel.Checksum, &rel.Size, &rel.NativeVersionCode); err != nil {
			return nil, err
		}
		out[rel.NativeVersionCode] = rel
	}
	return out, rows.Err()
}
