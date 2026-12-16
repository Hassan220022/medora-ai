/**
 * Vault adapter tests (Team B native architecture).
 *
 * The native SecureVault module is mocked at the expo-modules-core
 * boundary, exactly where modules/secure-vault/src/index.ts resolves it.
 * These tests prove JS-layer behavior only: gate ordering, fallback
 * refusal, and that no raw key is persisted. They prove nothing about
 * real-device Keychain/Keystore/SQLCipher behavior.
 */

declare const require: (id: string) => any;
declare const __dirname: string;
declare const Buffer: any;

const FAKE_DB_KEY = "ab".repeat(32); // 64 hex chars; test fixture, not a real key

interface Harness {
  calls: string[];
  files: Map<string, string>;
  secureStore: any;
  sqlite: any;
  native: any;
  keys: any;
  vault: any;
  database: any;
  repositoriesModule: any;
  nativeVault: any;
}

function loadHarness(options: {
  nativePresent: boolean;
  gateStatus?: string;
  cipherVersion?: string;
  biometricHardware?: boolean;
  biometricEnrolled?: boolean;
  keyStateStatus?: string;
  keyStateAuthRequired?: boolean;
  keyStateWrapping?: string;
}): Harness {
  jest.resetModules();
  const calls: string[] = [];
  const files = new Map<string, string>();
  const gateStatus = options.gateStatus ?? "authenticated";
  const hardware = options.biometricHardware ?? true;
  const enrolled = options.biometricEnrolled ?? true;

  const native = {
    isAvailable: jest.fn(() => true),
    getVaultDirectory: jest.fn(async (vaultId: string) => {
      calls.push("getVaultDirectory");
      return `file:///vaults/${vaultId}`;
    }),
    ensureVault: jest.fn(async (vaultId: string, requireBiometric: boolean) => {
      calls.push("ensureVault");
      return {
        vaultId,
        status: "locked",
        authRequired: requireBiometric,
        enrollmentBound: true,
        wrapping: "secure_enclave",
      };
    }),
    getKeyState: jest.fn(async (vaultId: string) => ({
      vaultId,
      status: options.keyStateStatus ?? "locked",
      authRequired: options.keyStateAuthRequired ?? true,
      enrollmentBound: true,
      wrapping: options.keyStateWrapping ?? "secure_enclave",
    })),
    unlockVault: jest.fn(async () => {
      calls.push("unlockVault");
      return { status: gateStatus, method: "face_id" };
    }),
    lockVault: jest.fn(async () => {
      calls.push("lockVault");
    }),
    encryptFile: jest.fn(async (request: any) => {
      calls.push("encryptFile");
      const plaintext = files.get(request.sourcePath) ?? "";
      files.set(request.destinationPath, `MDVAULT1:${plaintext}`);
      if (request.deleteSourceAfterSuccess) files.delete(request.sourcePath);
      return {
        destinationPath: request.destinationPath,
        plaintextBytes: plaintext.length,
        containerBytes: plaintext.length + 84,
        chunkCount: 1,
        sha256Plaintext: "c".repeat(64),
      };
    }),
    decryptFile: jest.fn(async (request: any) => {
      calls.push("decryptFile");
      const container = files.get(request.sourcePath) ?? "";
      const plaintext = container.replace(/^MDVAULT1:/, "");
      files.set(request.destinationPath, plaintext);
      return {
        destinationPath: request.destinationPath,
        plaintextBytes: plaintext.length,
        chunkCount: 1,
        sha256Plaintext: "c".repeat(64),
      };
    }),
    revealDatabaseKeyForSqlCipher: jest.fn(async () => {
      calls.push("revealDatabaseKeyForSqlCipher");
      return FAKE_DB_KEY;
    }),
    secureDelete: jest.fn(async (path: string) => {
      calls.push("secureDelete");
      files.delete(path);
    }),
    applyBackupExclusion: jest.fn(async (path: string) => ({
      path,
      excludedFromBackup: true,
      protection: "complete",
    })),
    destroyVault: jest.fn(async () => {
      calls.push("destroyVault");
    }),
  };

  const fileSystem = {
    documentDirectory: "file:///docs/",
    cacheDirectory: "file:///cache/",
    EncodingType: { Base64: "base64", UTF8: "utf8" },
    getInfoAsync: jest.fn(async (uri: string) => ({ exists: files.has(uri) })),
    makeDirectoryAsync: jest.fn(async () => undefined),
    copyAsync: jest.fn(async ({ from, to }: any) => {
      files.set(to, files.get(from) ?? "synthetic-bytes");
    }),
    readAsStringAsync: jest.fn(async (uri: string, opts?: any) => {
      const content = files.get(uri);
      if (content === undefined) throw new Error("not found");
      if (opts?.encoding === "base64") {
        return Buffer.from(content, "utf8").toString("base64");
      }
      return content;
    }),
    writeAsStringAsync: jest.fn(async (uri: string, contents: string) => {
      files.set(uri, contents);
    }),
    deleteAsync: jest.fn(async (uri: string) => {
      files.delete(uri);
    }),
  };

  const secureStore = {
    isAvailableAsync: jest.fn(async () => true),
    getItemAsync: jest.fn(async () => null),
    setItemAsync: jest.fn(async () => undefined),
    deleteItemAsync: jest.fn(async () => undefined),
  };

  const statements: string[] = [];
  const db = {
    execAsync: jest.fn(async (sql: string) => {
      statements.push(sql);
    }),
    runAsync: jest.fn(async () => ({ lastInsertRowId: 1, changes: 1 })),
    getAllAsync: jest.fn(async () => []),
    getFirstAsync: jest.fn(async (sql: string) => {
      if (sql.includes("cipher_version")) {
        return { cipher_version: options.cipherVersion ?? "4.5.0 community" };
      }
      if (sql.includes("integrity_check")) return { integrity_check: "ok" };
      if (sql.includes("user_version")) return { user_version: 1 };
      if (sql.includes("sqlite_master")) return { name: "reference_chunks_fts" };
      if (sql.includes("COUNT")) return { n: 0 };
      return null;
    }),
    withTransactionAsync: jest.fn(async (task: any) => task()),
    closeAsync: jest.fn(async () => undefined),
    __statements: statements,
  };
  const sqlite = {
    openDatabaseAsync: jest.fn(async (name: string) => {
      calls.push(`openDatabaseAsync:${name}`);
      return db;
    }),
    deleteDatabaseAsync: jest.fn(async () => undefined),
    __db: db,
  };

  jest.doMock("expo-modules-core", () => ({
    requireOptionalNativeModule: (name: string) =>
      name === "SecureVault" && options.nativePresent ? native : null,
  }));
  jest.doMock("expo-file-system", () => fileSystem);
  jest.doMock("expo-file-system/legacy", () => fileSystem);
  jest.doMock("expo-secure-store", () => secureStore);
  jest.doMock("expo-sqlite", () => sqlite);
  jest.doMock("expo-local-authentication", () => ({
    hasHardwareAsync: jest.fn(async () => hardware),
    isEnrolledAsync: jest.fn(async () => enrolled),
    authenticateAsync: jest.fn(async () => ({ success: true })),
  }));
  jest.doMock("expo-crypto", () => ({
    getRandomBytes: jest.fn((n: number) => new Uint8Array(n).fill(7)),
  }));

  return {
    calls,
    files,
    secureStore,
    sqlite,
    native,
    keys: require("../security/keys"),
    vault: require("../security/vault"),
    database: require("../db/database"),
    repositoriesModule: require("../db/repositories"),
    nativeVault: require("../security/nativeVault"),
  };
}

describe("native vault present", () => {
  it("reports native status and ensureVaultKey returns readiness, never a key", async () => {
    const h = loadHarness({ nativePresent: true });
    const status = h.keys.getVaultServiceStatus();
    expect(status.mode).toBe("native");
    expect(status.canStoreRealRecords).toBe(true);
    expect(status.production).toBe(true);
    expect(h.vault.encryptionAvailable).toBe(true);

    const ready = await h.keys.ensureVaultKey();
    expect(ready).toBe(true);
    expect(typeof ready).toBe("boolean");
    expect(h.native.ensureVault).toHaveBeenCalledWith("guest", true);
    // No raw key is read from or written to SecureStore; legacy entry deleted.
    expect(h.secureStore.getItemAsync).not.toHaveBeenCalled();
    expect(h.secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(h.secureStore.deleteItemAsync).toHaveBeenCalledWith("medora.vaultKey.v1");
  });

  it("opens SQLCipher via gate-then-reveal, PRAGMA key first, key never persisted", async () => {
    const h = loadHarness({ nativePresent: true });
    const db = await h.database.getDatabase();
    expect(db).not.toBeNull();
    expect(h.calls.indexOf("unlockVault")).toBeGreaterThanOrEqual(0);
    expect(h.calls.indexOf("unlockVault")).toBeLessThan(
      h.calls.indexOf("revealDatabaseKeyForSqlCipher"),
    );
    expect(h.native.revealDatabaseKeyForSqlCipher).toHaveBeenCalledWith(
      "guest",
      expect.any(String),
    );
    expect(h.sqlite.openDatabaseAsync).toHaveBeenCalledWith("medora-guest.db");
    const statements: string[] = h.sqlite.__db.__statements;
    expect(statements[0]).toBe(`PRAGMA key = "x'${FAKE_DB_KEY}'";`);
    expect(h.database.isSqlCipherAvailable()).toBe(true);
    expect(h.database.getDatabaseStatus().canStoreRealRecords).toBe(true);
    expect(h.secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(h.secureStore.getItemAsync).not.toHaveBeenCalled();

    // Cached handle: no second gate/reveal.
    await h.database.getDatabase();
    expect(h.native.revealDatabaseKeyForSqlCipher).toHaveBeenCalledTimes(1);
  });

  it("refuses a plain-SQLite build instead of storing real records unencrypted", async () => {
    const h = loadHarness({ nativePresent: true, cipherVersion: "" });
    const db = await h.database.getDatabase();
    expect(db).toBeNull();
    expect(h.database.isSqlCipherAvailable()).toBe(false);
    expect(h.database.getDatabaseStatus().canStoreRealRecords).toBe(false);
    expect(h.database.getDatabaseStatus().errorCode).toBe("sqlcipher_unavailable");
    await expect(
      h.repositoriesModule.repositories.upsertProfile({
        id: "profile-real",
        role: "patient",
        displayName: "Real Person",
        locale: "en",
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    ).rejects.toThrow(/SQLCipher/);
  });

  it("imports and reads files through native object requests with no raw key", async () => {
    const h = loadHarness({ nativePresent: true });
    h.files.set("file:///picker/lab.txt", "HbA1c 7.8");
    const imported = await h.vault.vaultImportFile("file:///picker/lab.txt", "doc-1");
    expect(imported.vaultPath).toBe("file:///vaults/guest/doc-1.mdvault");
    expect(imported.sha256).toBe("c".repeat(64));
    expect(imported.bytes).toBe("HbA1c 7.8".length);

    const request = h.native.encryptFile.mock.calls[0][0];
    expect(request.vaultId).toBe("guest");
    expect(request.destinationPath).toBe(imported.vaultPath);
    expect(request.deleteSourceAfterSuccess).toBe(true);
    expect(request).not.toHaveProperty("keyHex");
    expect(request).not.toHaveProperty("key");
    // Plaintext staging copy was secure-deleted by native (flag honored).
    expect(h.files.has(request.sourcePath)).toBe(false);

    const text = await h.vault.vaultReadText(imported.vaultPath);
    expect(text).toBe("HbA1c 7.8");
    expect(h.native.decryptFile).toHaveBeenCalled();
    // Preview temp was secure-deleted after reading.
    const previewPath = h.native.decryptFile.mock.calls[0][0].destinationPath;
    expect(h.files.has(previewPath)).toBe(false);

    await h.vault.vaultDelete(imported.vaultPath);
    expect(h.native.secureDelete).toHaveBeenCalledWith(imported.vaultPath);
  });

  it("decrypts to a gated temp file for preview/render and secure-deletes it", async () => {
    const h = loadHarness({ nativePresent: true });
    h.files.set("file:///picker/report.pdf", "pdf-bytes");
    const imported = await h.vault.vaultImportFile("file:///picker/report.pdf", "doc-pdf");
    const temp = await h.vault.vaultDecryptToTemp(imported.vaultPath);
    expect(typeof temp).toBe("string");
    expect(temp).not.toBe(imported.vaultPath);
    expect(h.files.get(temp)).toBe("pdf-bytes");
    const request = h.native.decryptFile.mock.calls.at(-1)[0];
    expect(request.vaultId).toBe("guest");
    expect(request.sourcePath).toBe(imported.vaultPath);
    expect(request).not.toHaveProperty("keyHex");
    await h.vault.vaultSecureDeleteTemp(temp);
    expect(h.native.secureDelete).toHaveBeenCalledWith(temp);
    expect(h.files.has(temp)).toBe(false);
    // In-memory synthetic paths never produce a plaintext temp file.
    expect(await h.vault.vaultDecryptToTemp("memory-vault://demo/x.pdf")).toBeNull();
  });

  it("lock zeroises natively and wipe destroys the vault", async () => {
    const h = loadHarness({ nativePresent: true });
    await h.keys.lockApp();
    expect(h.keys.isLocked()).toBe(true);
    expect(h.native.lockVault).toHaveBeenCalledWith("guest");
    expect(await h.database.getDatabase()).toBeNull();

    expect(await h.keys.unlockWithBiometrics()).toBe(true);
    expect(h.keys.isLocked()).toBe(false);

    await h.keys.wipeKeys();
    expect(h.native.destroyVault).toHaveBeenCalledWith("guest");
    expect(h.secureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("maps roles to separate opaque vault ids and rejects PHI-shaped ids", () => {
    const h = loadHarness({ nativePresent: true });
    expect(h.keys.vaultIdForRole("guest")).toBe("guest");
    expect(h.keys.vaultIdForRole("clinician", "abc-123")).toBe("clinician:abc-123");
    expect(h.keys.vaultIdForRole("patient", "Jane Doe")).toBe("patient");
    expect(() => h.keys.setActiveVaultId("Jane Doe")).toThrow();
    expect(h.database.databaseNameForVault("clinician:abc-123")).toBe(
      "medora-clinician_abc-123.db",
    );
  });
});

describe("biometric gate denied", () => {
  it("never reveals the database key and refuses real records", async () => {
    const h = loadHarness({ nativePresent: true, gateStatus: "denied" });
    expect(await h.database.getDatabase()).toBeNull();
    expect(h.native.unlockVault).toHaveBeenCalled();
    expect(h.native.revealDatabaseKeyForSqlCipher).not.toHaveBeenCalled();
    expect(h.sqlite.openDatabaseAsync).not.toHaveBeenCalled();
    expect(h.database.getDatabaseStatus().errorCode).toBe("biometric_denied");

    expect(await h.keys.unlockWithBiometrics()).toBe(false);

    h.files.set("file:///picker/lab.txt", "real lab");
    await expect(
      h.vault.vaultImportFile("file:///picker/lab.txt", "doc-real"),
    ).rejects.toThrow(/not completed|locked/);
    expect(h.native.encryptFile).not.toHaveBeenCalled();

    await expect(
      h.repositoriesModule.repositories.createPatientScope({
        ownerProfileId: "profile-real",
        displayName: "Real Person",
      }),
    ).rejects.toThrow(/vault unlock was cancelled/);
    expect(h.database.memoryStore.patientScopes.size).toBe(0);
  });
});

describe("biometric enrollment detection", () => {
  it("creates the vault without a biometric gate when biometrics are not enrolled, SQLCipher still opens", async () => {
    const h = loadHarness({
      nativePresent: true,
      biometricEnrolled: false,
      keyStateStatus: "absent",
    });
    expect(await h.nativeVault.isBiometricEnrolled()).toBe(false);

    const db = await h.database.getDatabase();
    expect(db).not.toBeNull();
    expect(h.native.ensureVault).toHaveBeenCalledWith("guest", false);
    expect(h.database.isSqlCipherAvailable()).toBe(true);
    expect(h.database.getDatabaseStatus().canStoreRealRecords).toBe(true);
    // SQLCipher key came from native reveal; still never in SecureStore.
    expect(h.native.revealDatabaseKeyForSqlCipher).toHaveBeenCalledWith(
      "guest",
      expect.any(String),
    );
    expect(h.secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(h.secureStore.getItemAsync).not.toHaveBeenCalled();
  });

  it("creates the vault with a biometric gate when biometrics are enrolled", async () => {
    const h = loadHarness({
      nativePresent: true,
      biometricEnrolled: true,
      keyStateStatus: "absent",
    });
    expect(await h.nativeVault.isBiometricEnrolled()).toBe(true);

    const db = await h.database.getDatabase();
    expect(db).not.toBeNull();
    expect(h.native.ensureVault).toHaveBeenCalledWith("guest", true);
    expect(h.database.getDatabaseStatus().canStoreRealRecords).toBe(true);
  });

  it("treats hardware without enrollment as not enrolled", async () => {
    const h = loadHarness({
      nativePresent: true,
      biometricHardware: true,
      biometricEnrolled: false,
      keyStateStatus: "absent",
    });
    expect(await h.nativeVault.isBiometricEnrolled()).toBe(false);
    await h.database.getDatabase();
    expect(h.native.ensureVault).toHaveBeenCalledWith("guest", false);
  });

  it("recovers an empty legacy biometric vault when no database file exists", async () => {
    const h = loadHarness({
      nativePresent: true,
      biometricEnrolled: false,
      keyStateStatus: "locked",
      keyStateAuthRequired: true,
      keyStateWrapping: "keychain",
    });
    // Simulate the legacy vault: unlock reports not_enrolled until it is
    // recreated without requireBiometric.
    let requiresBiometric = true;
    h.native.ensureVault.mockImplementation(
      async (vaultId: string, requireBiometric: boolean) => {
        h.calls.push("ensureVault");
        requiresBiometric = requireBiometric;
        return {
          vaultId,
          status: "locked",
          authRequired: requireBiometric,
          enrollmentBound: true,
          wrapping: "keychain",
        };
      },
    );
    h.native.unlockVault.mockImplementation(async () => {
      h.calls.push("unlockVault");
      return requiresBiometric
        ? { status: "not_enrolled", method: "none" }
        : { status: "no_auth_required", method: "none" };
    });

    const db = await h.database.getDatabase();
    expect(db).not.toBeNull();
    expect(h.native.destroyVault).toHaveBeenCalledWith("guest");
    expect(h.native.ensureVault).toHaveBeenCalledWith("guest", false);
    expect(h.database.getDatabaseStatus().canStoreRealRecords).toBe(true);
  });

  it("never destroys a vault whose database file already exists", async () => {
    const h = loadHarness({
      nativePresent: true,
      biometricEnrolled: false,
      gateStatus: "not_enrolled",
      keyStateStatus: "locked",
      keyStateAuthRequired: true,
      keyStateWrapping: "keychain",
    });
    h.files.set("file:///docs/SQLite/medora-guest.db", "cipher-bytes");

    expect(await h.database.getDatabase()).toBeNull();
    expect(h.native.destroyVault).not.toHaveBeenCalled();
    expect(h.native.ensureVault).not.toHaveBeenCalled();
    expect(h.database.getDatabaseStatus().errorCode).toBe("biometric_not_enrolled");

    await expect(
      h.repositoriesModule.repositories.createPatientScope({
        ownerProfileId: "profile-real",
        displayName: "Real Person",
      }),
    ).rejects.toThrow(/biometric.*not enrolled/i);
  });
});

describe("NON-PRODUCTION fallback (native module absent)", () => {
  it("surfaces honest unavailable status and never opens SQLite", async () => {
    const h = loadHarness({ nativePresent: false });
    const status = h.keys.getVaultServiceStatus();
    expect(status.mode).toBe("non_production_fallback");
    expect(status.nativeAvailable).toBe(false);
    expect(status.encryptionAvailable).toBe(false);
    expect(status.canStoreRealRecords).toBe(false);
    expect(status.production).toBe(false);
    expect(status.label).toMatch(/NON-PRODUCTION/);
    expect(h.vault.encryptionAvailable).toBe(false);
    expect(await h.keys.ensureVaultKey()).toBe(false);

    expect(await h.database.getDatabase()).toBeNull();
    expect(h.sqlite.openDatabaseAsync).not.toHaveBeenCalled();
    expect(h.database.getDatabaseStatus().canStoreRealRecords).toBe(false);
    const stats = await h.database.getStorageStats();
    expect(stats.dbAvailable).toBe(false);
    expect(stats.canStoreRealRecords).toBe(false);
    expect(stats.vaultMode).toBe("non_production_fallback");
  });

  it("refuses real files and records; synthetic demo data works in memory", async () => {
    const h = loadHarness({ nativePresent: false });
    h.files.set("file:///picker/lab.txt", "real lab");

    await expect(
      h.vault.vaultImportFile("file:///picker/lab.txt", "doc-real"),
    ).rejects.toThrow(/NON-PRODUCTION fallback/);

    const synthetic = await h.vault.vaultImportFile(
      "file:///picker/lab.txt",
      "doc-demo",
      { synthetic: true },
    );
    expect(synthetic.vaultPath).toMatch(/^memory-vault:\/\//);
    expect(await h.vault.vaultReadText(synthetic.vaultPath)).toBe("real lab");

    await expect(
      h.repositoriesModule.repositories.upsertProfile({
        id: "profile-real",
        role: "patient",
        displayName: "Real Person",
        locale: "en",
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    ).rejects.toThrow(/NON-PRODUCTION fallback/);
    expect(h.database.memoryStore.profiles.size).toBe(0);

    const scope = await h.repositoriesModule.repositories.createPatientScope({
      ownerProfileId: "demo-owner",
      displayName: "Synthetic Demo Patient",
      synthetic: true,
    });
    expect(scope.synthetic).toBe(true);

    await h.repositoriesModule.seedDemoData();
    const demoScope = await h.repositoriesModule.repositories.getPatientScope(
      h.repositoriesModule.DEMO_IDS.patientScope,
    );
    expect(demoScope?.synthetic).toBe(true);
    expect(h.secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(h.secureStore.getItemAsync).not.toHaveBeenCalled();
  });
});

describe("source regression: no raw-key paths remain", () => {
  it("security/db sources contain no keyHex or SecureStore key storage", () => {
    const fs = require("fs");
    const path = require("path");
    const files = [
      "../security/nativeVault.ts",
      "../security/keys.ts",
      "../security/vault.ts",
      "../db/database.ts",
      "../db/repositories.ts",
    ];
    for (const file of files) {
      const source = fs.readFileSync(path.join(__dirname, file), "utf8");
      expect(source).not.toMatch(/keyHex/);
      expect(source).not.toMatch(/setItemAsync/);
      expect(source).not.toMatch(/getItemAsync/);
      expect(source).not.toMatch(/encryptFile\(\s*source/);
      expect(source).not.toMatch(/ensureVaultKey\(\).*PRAGMA/);
    }
    const databaseSource = fs.readFileSync(
      path.join(__dirname, "../db/database.ts"),
      "utf8",
    );
    expect(databaseSource).toMatch(/acquireDatabaseKeyForSqlCipher/);
    const nativeVaultSource = fs.readFileSync(
      path.join(__dirname, "../security/nativeVault.ts"),
      "utf8",
    );
    expect(nativeVaultSource).toMatch(
      /unlockVault\(id, reason\)[\s\S]*revealDatabaseKeyForSqlCipher\(id, reason\)/,
    );
  });
});
