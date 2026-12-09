-- #666: Fahrer-App über das Portal verteilen. Je hochgeladener Release-APK eine Zeile; die Datei selbst liegt
-- außerhalb des Webroots (FAHRER_APP_DIR, sonst /home/radmin/web/randlweb.de/fahrer-app) als fahrer-app-<versionCode>.apk.
-- Die neueste Version (höchster version_code) geht in /api/fahrer/heute als Feld app an die Geräte.

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS fahrer_app_version (
  version_code    INT UNSIGNED  NOT NULL PRIMARY KEY COMMENT 'versionCode aus build.gradle, steigt mit jedem Release',
  version_name    VARCHAR(40)   NOT NULL COMMENT 'versionName, z. B. 0.11.0',
  dateiname       VARCHAR(80)   NOT NULL COMMENT 'Name in FAHRER_APP_DIR',
  groesse         INT UNSIGNED  NOT NULL,
  sha256          CHAR(64)      NOT NULL,
  hinweis         VARCHAR(500)  NULL COMMENT 'was neu ist, für die Download-Seite',
  hochgeladen_am  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  hochgeladen_von VARCHAR(120)  NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
