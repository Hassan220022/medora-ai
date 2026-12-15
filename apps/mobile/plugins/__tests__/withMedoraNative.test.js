/**
 * Pure-logic tests for the config plugin. Runs under plain Jest/Node —
 * @expo/config-plugins is required lazily by the plugin itself and is not
 * needed here.
 */
const plugin = require("../withMedoraNative");

const {
  ANDROID_PERMISSIONS,
  assertSqlCipher,
  buildBackupRulesXml,
  buildDataExtractionRulesXml,
  ensureGoogleMaven,
  stripLiteRtDependency,
  mergeAndroidPermissions,
  mergeInfoPlist,
  patchPbxprojForLiteRTLM,
} = plugin;

describe("mergeInfoPlist", () => {
  it("adds camera/photo/microphone/FaceID strings and honours overrides", () => {
    const merged = mergeInfoPlist({ Existing: "keep" }, { NSCameraUsageDescription: "custom" });
    expect(merged.Existing).toBe("keep");
    expect(merged.NSCameraUsageDescription).toBe("custom");
    expect(merged.NSPhotoLibraryUsageDescription).toMatch(/photo library/i);
    expect(merged.NSMicrophoneUsageDescription).toMatch(/microphone/i);
    expect(merged.NSFaceIDUsageDescription).toMatch(/Face ID/);
  });
});

describe("mergeAndroidPermissions", () => {
  it("adds required permissions once, preserving existing entries", () => {
    const merged = mergeAndroidPermissions(["android.permission.CAMERA", "custom.PERM"]);
    expect(merged).toContain("custom.PERM");
    for (const permission of ANDROID_PERMISSIONS) {
      expect(merged.filter((p) => p === permission)).toHaveLength(1);
    }
    expect(merged).toContain("android.permission.FOREGROUND_SERVICE_DATA_SYNC");
    expect(merged).toContain("android.permission.POST_NOTIFICATIONS");
  });
});

describe("backup rules", () => {
  it("exclude model, vault, database and sharedpref domains", () => {
    for (const xml of [buildBackupRulesXml(), buildDataExtractionRulesXml()]) {
      expect(xml).toContain('<exclude domain="file" path="models/"/>');
      expect(xml).toContain('<exclude domain="file" path="vault/"/>');
      expect(xml).toContain('<exclude domain="database" path="."/>');
      expect(xml).toContain('<exclude domain="sharedpref" path="."/>');
    }
    const extraction = buildDataExtractionRulesXml();
    expect(extraction).toContain("<cloud-backup>");
    expect(extraction).toContain("<device-transfer>");
  });
});

describe("assertSqlCipher", () => {
  it("passes when expo-sqlite has useSQLCipher", () => {
    expect(
      assertSqlCipher({ plugins: [["expo-sqlite", { useSQLCipher: true }]] }),
    ).toBe(true);
  });

  it("throws when expo-sqlite is missing or unencrypted", () => {
    expect(() => assertSqlCipher({ plugins: [] })).toThrow(/expo-sqlite/);
    expect(() => assertSqlCipher({ plugins: ["expo-sqlite"] })).toThrow(/SQLCipher/);
    expect(() =>
      assertSqlCipher({ plugins: [["expo-sqlite", { useSQLCipher: false }]] }),
    ).toThrow(/SQLCipher/);
  });

  it("can be downgraded only explicitly", () => {
    expect(assertSqlCipher({ plugins: [] }, { allowMissingSqlCipher: true })).toBe(false);
  });
});

describe("gradle helpers", () => {
  it("ensureGoogleMaven is idempotent", () => {
    const gradle = "buildscript {\n  repositories {\n    mavenCentral()\n  }\n}\n";
    const once = ensureGoogleMaven(gradle);
    expect(once).toContain("google()");
    expect(ensureGoogleMaven(once)).toBe(once);
  });

  it("stripLiteRtDependency keeps litertlm off the app compile classpath", () => {
    // App-level pin pulled kotlin-stdlib 2.4.0 into :app compile and
    // failed :app:compileDebugKotlin (EAS a9bcb312); the exact pin lives
    // only in modules/medgemma/android/build.gradle.
    const gradle =
      "dependencies {\n" +
      "    implementation 'com.facebook.react:react-android'\n" +
      "    implementation 'com.google.ai.edge.litertlm:litertlm-android:0.20.1'\n}\n";
    const once = stripLiteRtDependency(gradle);
    expect(once).not.toContain("litertlm-android");
    expect(once).toContain("com.facebook.react:react-android");
    expect(stripLiteRtDependency(once)).toBe(once);
  });
});

const SYNTHETIC_PBXPROJ = [
  "// !$*UTF8*$!",
  "{",
  "\tarchiveVersion = 1;",
  "\tclasses = {",
  "\t};",
  "\tobjectVersion = 56;",
  "\tobjects = {",
  "",
  "/* Begin PBXNativeTarget section */",
  "\t\tABCDEF0123456789ABCDEF01 /* Medora */ = {",
  "\t\t\tisa = PBXNativeTarget;",
  "\t\t\tname = Medora;",
  "\t\t};",
  "/* End PBXNativeTarget section */",
  "",
  "/* Begin PBXProject section */",
  "\t\tABCDEF0123456789ABCDEF02 /* Project object */ = {",
  "\t\t\tisa = PBXProject;",
  "\t\t\tmainGroup = ABCDEF0123456789ABCDEF03;",
  "\t\t};",
  "/* End PBXProject section */",
  "\t};",
  "\trootObject = ABCDEF0123456789ABCDEF02 /* Project object */;",
  "}",
  "",
].join("\n");

describe("patchPbxprojForLiteRTLM", () => {
  it("adds the exact-version SPM package, product dependency and references", () => {
    const result = patchPbxprojForLiteRTLM(SYNTHETIC_PBXPROJ);
    expect(result.changed).toBe(true);
    expect(result.content).toContain("XCRemoteSwiftPackageReference");
    expect(result.content).toContain("https://github.com/google-ai-edge/LiteRT-LM");
    expect(result.content).toContain("kind = exactVersion;");
    expect(result.content).toContain("version = 0.20.1;");
    expect(result.content).toContain("productName = LiteRTLM;");
    expect(result.content).toContain("packageReferences = (");
    expect(result.content).toContain("packageProductDependencies = (");
  });

  it("is idempotent", () => {
    const once = patchPbxprojForLiteRTLM(SYNTHETIC_PBXPROJ);
    const twice = patchPbxprojForLiteRTLM(once.content);
    expect(twice.changed).toBe(false);
    expect(twice.reason).toBe("already-present");
    expect(twice.content).toBe(once.content);
  });

  it("refuses to patch when anchors are missing", () => {
    const result = patchPbxprojForLiteRTLM("{ objects = {}; }");
    expect(result.changed).toBe(false);
    expect(result.reason).toBe("anchors-not-found");
  });
});
