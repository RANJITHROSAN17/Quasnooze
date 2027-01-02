# Verify a Windows download

Download the file you want and `SHA256SUMS.txt` from the **same GitHub release**.
Save them in the same folder. Replace `<version>` below with the version in the
filename, without the tag’s leading `v`.

- `Quasnooze-Setup-<version>-win-x64.exe` is the installer.
- `Quasnooze-Portable-<version>-win-x64.zip` is the portable archive.
- `SHA256SUMS.txt` lists the expected SHA-256 hash for each file.
- `build-manifest.json` identifies the source commit and records signing status.

## PowerShell

Open PowerShell in the download folder. For the portable archive, substitute
its full filename on the first line.

```powershell
$file = 'Quasnooze-Setup-<version>-win-x64.exe'
(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
Select-String -Path .\SHA256SUMS.txt -SimpleMatch $file
```

## macOS or Linux

In the download folder, run the following command with the actual filename.
On Linux you can also use `sha256sum` if `shasum` is unavailable.

```sh
shasum -a 256 'Quasnooze-Setup-<version>-win-x64.exe'
cat SHA256SUMS.txt
```

Compare all 64 characters with the hash on the line for that exact filename.
Uppercase and lowercase letters are equivalent.

## If the hashes match

The file matches the bytes listed in the release. A match establishes neither
the publisher’s identity nor whether anyone audited the code.

Windows SmartScreen may warn about an unknown publisher because the preview
is unsigned. Only if the hash matches and you trust the release, select
**More info** and then **Run anyway**. If you prefer to inspect the source,
follow the [Windows build instructions](../README.md#windows-desktop-app).

## If the hashes differ or the filename is missing

Do not run or extract the file. Record the filename and both hashes if
available. Delete the download, fetch the asset and checksum list again from
the same release, and repeat the comparison. If it still fails, open an issue
with the release tag, filename, expected hash and actual hash. Leave the
binary out of the report.
