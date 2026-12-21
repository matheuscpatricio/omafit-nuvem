import { copyFileSync, cpSync, mkdirSync, writeFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const distDir = join(__dirname, "dist");
const assetsDir = join(distDir, "assets");
const buildId = Date.now().toString(36);

mkdirSync(assetsDir, { recursive: true });
copyFileSync(join(distDir, "main.min.js"), join(assetsDir, `main-${buildId}.min.js`));
copyFileSync(join(distDir, "home.min.js"), join(assetsDir, `home-${buildId}.min.js`));
copyFileSync(join(distDir, "widget.min.js"), join(assetsDir, `widget-${buildId}.min.js`));
copyFileSync(join(distDir, "widget-footwear.min.js"), join(assetsDir, `widget-footwear-${buildId}.min.js`));
copyFileSync(join(distDir, "storefront-legacy.min.js"), join(assetsDir, `storefront-legacy-${buildId}.min.js`));
copyFileSync(join(distDir, "storefront-legacy-footwear.min.js"), join(assetsDir, `storefront-legacy-footwear-${buildId}.min.js`));
const loaderSource = join(__dirname, "public", "storefront-legacy-loader.min.js");
if (existsSync(loaderSource)) {
	copyFileSync(loaderSource, join(distDir, "storefront-legacy-loader.min.js"));
}
const modelsSource = join(__dirname, "public", "models");
if (existsSync(modelsSource)) {
	cpSync(modelsSource, join(distDir, "models"), { recursive: true });
}

mkdirSync(distDir, { recursive: true });

const indexHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Omafit Nuvemshop</title>
  <style>
    body {
      margin: 0;
      font-family: Inter, Arial, sans-serif;
      background: #f5f7fb;
    }
  </style>
</head>
<body>
  <script type="module" src="/assets/main-${buildId}.min.js"></script>
</body>
</html>`;

writeFileSync(join(distDir, "index.html"), indexHtml);

const appHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Omafit App</title>
  <style>
    html, body {
      margin: 0;
      min-height: 100%;
      background: #f5f7fb;
      font-family: Inter, Arial, sans-serif;
    }

    #app {
      min-height: 100vh;
    }
  </style>
</head>
<body>
  <div id="app"></div>
  <script type="module">
    const omafitDebugLog = () => {};

    const homeModuleUrl = \`/assets/home-${buildId}.min.js?debug=b68c2f-v2\`;
    omafitDebugLog("app_html_boot", {
      href: window.location.href,
      userAgent: navigator.userAgent,
      homeModuleUrl,
      clientId: new URLSearchParams(window.location.search).get("client_id") || new URLSearchParams(window.location.search).get("clientId") || null,
    }, "H1");

    const showAdminFailure = (title, detail) => {
      const root = document.getElementById("app");
      if (!root) return;
      root.innerHTML = [
        "<div style=\\"max-width:720px;margin:32px auto;padding:24px;border:1px solid #e5e7eb;border-radius:18px;background:#fff;font-family:Inter,Arial,sans-serif;\\">",
        "<h1 style=\\"margin:0 0 12px;\\">Omafit</h1>",
        "<p style=\\"margin:0;\\">" + title + "</p>",
        detail ? "<pre style=\\"margin-top:12px;white-space:pre-wrap;word-break:break-word;background:#f8fafc;padding:12px;border-radius:12px;\\">" + detail + "</pre>" : "",
        "</div>",
      ].join("");
    };

    window.addEventListener("error", (event) => {
      omafitDebugLog("window_error", {
        message: event.message,
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno,
      }, "H3");
      showAdminFailure("Erro ao executar o painel.", event.message || "Erro desconhecido.");
    });

    window.addEventListener("unhandledrejection", (event) => {
      const reason = event.reason instanceof Error ? event.reason.message : String(event.reason);
      omafitDebugLog("unhandled_rejection", {
        reason,
      }, "H3");
      showAdminFailure("Erro ao executar o painel.", reason);
    });

    import(homeModuleUrl)
      .then(() => {
        omafitDebugLog("home_module_import_success", {
          homeModuleUrl,
        }, "H1");
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        omafitDebugLog("home_module_import_failure", {
          homeModuleUrl,
          message,
          stack: error instanceof Error ? error.stack : null,
        }, "H2");
        showAdminFailure("Nao foi possivel carregar o painel do app.", message);
      });
  </script>
</body>
</html>`;

writeFileSync(join(distDir, "app.html"), appHtml);

const widgetHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta http-equiv="Permissions-Policy" content="camera=*, microphone=*, fullscreen=*">
  <meta http-equiv="Content-Security-Policy" content="frame-ancestors *">
  <title>Omafit Widget</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      min-height: 100vh;
      min-height: 100dvh;
      background: transparent;
      font-family: var(
        --omafit-store-font,
        system-ui,
        -apple-system,
        BlinkMacSystemFont,
        "Segoe UI",
        Roboto,
        sans-serif
      );
    }

    #app {
      width: 100%;
      height: 100%;
      min-height: 100vh;
      min-height: 100dvh;
    }
  </style>
</head>
<body>
  <div id="app"></div>
  <script type="module" src="/assets/widget-${buildId}.min.js"></script>
</body>
</html>`;

writeFileSync(join(distDir, "widget.html"), widgetHtml);

const widgetFootwearHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>Omafit Widget Footwear</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      min-height: 100vh;
      min-height: 100dvh;
      background: #f8fafc;
      font-family: var(
        --omafit-store-font,
        system-ui,
        -apple-system,
        BlinkMacSystemFont,
        "Segoe UI",
        Roboto,
        sans-serif
      );
    }

    #app {
      width: 100%;
      height: 100%;
      min-height: 100vh;
      min-height: 100dvh;
    }
  </style>
</head>
<body>
  <div id="app"></div>
  <script type="module" src="/assets/widget-footwear-${buildId}.min.js"></script>
</body>
</html>`;

writeFileSync(join(distDir, "widget-footwear.html"), widgetFootwearHtml);

const manifest = {
	name: "Omafit Nuvemshop",
	short_name: "Omafit",
	display: "standalone",
};

writeFileSync(join(distDir, "manifest.json"), JSON.stringify(manifest, null, 2));

console.log("Assets copiados para dist/");
