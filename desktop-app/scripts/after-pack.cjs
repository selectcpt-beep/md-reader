// CI sets CSC_IDENTITY_AUTO_DISCOVERY=false, so electron-builder skips resigning.
// The packed .app then still carries Electron's stale ad-hoc signature
// (Identifier=Electron). macOS Gatekeeper treats that as invalid / malware and
// moves the app to Trash. Batian's Mac fix was:
//   codesign --force --deep --sign - "<app>"
// This hook does the same in CI after pack, then verifies.
const path = require("node:path");
const { execFileSync } = require("node:child_process");

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") {
    return;
  }

  const appId = context.packager.appInfo.id;
  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);

  console.log(`[afterPack] Ad-hoc deep signing ${appPath} (identifier=${appId})`);
  execFileSync(
    "codesign",
    [
      "--force",
      "--deep",
      "--sign",
      "-",
      "--identifier",
      appId,
      appPath,
    ],
    { stdio: "inherit" },
  );

  console.log("[afterPack] codesign --verify --deep --strict --verbose=2");
  execFileSync(
    "codesign",
    ["--verify", "--deep", "--strict", "--verbose=2", appPath],
    { stdio: "inherit" },
  );

  console.log("[afterPack] codesign -dv --verbose=4");
  execFileSync("codesign", ["-dv", "--verbose=4", appPath], {
    stdio: "inherit",
  });
};
