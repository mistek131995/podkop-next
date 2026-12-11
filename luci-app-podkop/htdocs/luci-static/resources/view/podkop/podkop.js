"use strict";
"require view";
"require form";
"require baseclass";
"require network";
"require uci";

const COMPILED_ASSET_VERSION = "__COMPILED_ASSET_VERSION_VARIABLE__";
const UNCOMPILED_ASSET_VERSION = [
  "__COMPILED",
  "ASSET_VERSION_VARIABLE__",
].join("_");

function sanitizeAssetVersion(version) {
  return String(version || "").replace(/[^A-Za-z0-9_.~-]/g, "_");
}

async function getAssetVersion() {
  try {
    await uci.load("podkop");
    return (
      uci.get("podkop", "settings", "ui_asset_version") ||
      COMPILED_ASSET_VERSION
    );
  } catch (e) {
    return COMPILED_ASSET_VERSION;
  }
}

async function loadPodkopModules() {
  const defaultResourceVersion = L.env.resource_version;
  const assetVersion = sanitizeAssetVersion(await getAssetVersion());

  if (
    assetVersion &&
    assetVersion !== UNCOMPILED_ASSET_VERSION
  ) {
    // Let LuCI append the Podkop package asset version to dynamically loaded
    // view modules, so browsers fetch fresh UI code after package upgrades.
    L.env.resource_version = `podkop-${assetVersion}`;
  }

  try {
    const [main, settings, section, dashboard, diagnostic] = await Promise.all([
      L.require("view.podkop.main"),
      L.require("view.podkop.settings"),
      L.require("view.podkop.section"),
      L.require("view.podkop.dashboard"),
      L.require("view.podkop.diagnostic"),
    ]);

    return { main, settings, section, dashboard, diagnostic };
  } finally {
    L.env.resource_version = defaultResourceVersion;
  }
}

function setupCollapsibleSections(rootEl) {
  if (typeof document === "undefined" || !rootEl || typeof rootEl.querySelector !== "function") {
    return rootEl;
  }

  const sectionsContainer = rootEl.querySelector("#cbi-podkop-section");
  if (!sectionsContainer) {
    return rootEl;
  }

  if (!document.getElementById("podkop-collapsible-sections-style")) {
    const style = document.createElement("style");
    style.id = "podkop-collapsible-sections-style";
    style.textContent = `
      .podkop-section-header {
        cursor: pointer;
        user-select: none;
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 6px 0;
      }
      .podkop-section-chevron {
        display: inline-block;
        font-size: 0.75em;
        transition: transform 0.15s ease;
      }
      .podkop-section-header[aria-expanded="true"] .podkop-section-chevron {
        transform: rotate(90deg);
      }
    `;
    document.head.appendChild(style);
  }

  function findSectionHeader(node) {
    const firstChild = node.firstElementChild;
    if (firstChild && firstChild.tagName === "H3") {
      return { header: firstChild, insideNode: true };
    }

    let prev = node.previousElementSibling;
    while (prev) {
      if (prev.tagName === "H3" && prev !== sectionsContainer.firstElementChild) {
        return { header: prev, insideNode: false };
      }
      if (prev.hasAttribute("data-section-id")) {
        break;
      }
      prev = prev.previousElementSibling;
    }

    return null;
  }

  function setCollapsed(node, header, insideNode, collapsed) {
    header.setAttribute("aria-expanded", collapsed ? "false" : "true");
    if (insideNode) {
      Array.from(node.children).forEach((child) => {
        if (child !== header) {
          child.style.display = collapsed ? "none" : "";
        }
      });
    } else {
      node.style.display = collapsed ? "none" : "";
    }
  }

  function enhanceSection(node, defaultCollapsed) {
    if (node.dataset.podkopCollapsibleReady === "1") {
      return;
    }

    const found = findSectionHeader(node);
    if (!found) {
      return;
    }

    node.dataset.podkopCollapsibleReady = "1";
    const { header, insideNode } = found;

    if (!header.querySelector(".podkop-section-chevron")) {
      const chevron = document.createElement("span");
      chevron.className = "podkop-section-chevron";
      chevron.textContent = "\u25B6";
      header.prepend(chevron);
    }

    header.classList.add("podkop-section-header");
    setCollapsed(node, header, insideNode, defaultCollapsed);

    header.addEventListener("click", (event) => {
      if (event.target && event.target.closest("button, a, input, select")) {
        return;
      }
      const isExpanded = header.getAttribute("aria-expanded") === "true";
      setCollapsed(node, header, insideNode, isExpanded);
    });
  }

  sectionsContainer
    .querySelectorAll("[data-section-id]")
    .forEach((node) => enhanceSection(node, true));

  if (typeof MutationObserver !== "undefined") {
    const observer = new MutationObserver(() => {
      sectionsContainer
        .querySelectorAll("[data-section-id]")
        .forEach((node) => {
          if (node.dataset.podkopCollapsibleReady !== "1") {
            enhanceSection(node, false);
          } else if (node.querySelector(".cbi-input-invalid, .cbi-value-error")) {
            const found = findSectionHeader(node);
            if (found) {
              setCollapsed(node, found.header, found.insideNode, false);
            }
          }
        });
    });
    observer.observe(sectionsContainer, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  }

  return rootEl;
}

const EntryPoint = {
  async render() {
    const { main, settings, section, dashboard, diagnostic } =
      await loadPodkopModules();

    main.injectGlobalStyles();

    // Options of features the installed sing-box does not have are not created
    const singBoxFeatures = await main.CustomPodkopMethods.getSingBoxFeatures();

    const podkopMap = new form.Map(
      "podkop",
      _("Podkop Settings"),
      _("Configuration for Podkop service"),
    );
    // Enable tab views
    podkopMap.tabbed = true;

    // Sections tab
    const sectionsSection = podkopMap.section(
      form.TypedSection,
      "section",
      _("Sections"),
    );
    sectionsSection.anonymous = false;
    sectionsSection.addremove = true;
    sectionsSection.template = "cbi/simpleform";

    // Render section content
    section.createSectionContent(sectionsSection, singBoxFeatures);

    // Settings tab
    const settingsSection = podkopMap.section(
      form.TypedSection,
      "settings",
      _("Settings"),
    );
    settingsSection.anonymous = true;
    settingsSection.addremove = false;
    // Make it named [ config settings 'settings' ]
    settingsSection.cfgsections = function () {
      return ["settings"];
    };

    // Render settings content
    settings.createSettingsContent(settingsSection, singBoxFeatures);

    // Diagnostic tab
    const diagnosticSection = podkopMap.section(
      form.TypedSection,
      "diagnostic",
      _("Diagnostics"),
    );
    diagnosticSection.anonymous = true;
    diagnosticSection.addremove = false;
    diagnosticSection.cfgsections = function () {
      return ["diagnostic"];
    };

    // Render diagnostic content
    diagnostic.createDiagnosticContent(diagnosticSection);

    // Dashboard tab
    const dashboardSection = podkopMap.section(
      form.TypedSection,
      "dashboard",
      _("Dashboard"),
    );
    dashboardSection.anonymous = true;
    dashboardSection.addremove = false;
    dashboardSection.cfgsections = function () {
      return ["dashboard"];
    };

    // Render dashboard content
    dashboard.createDashboardContent(dashboardSection);

    // Inject core service
    main.coreService();

    const rendered = await podkopMap.render();
    return setupCollapsibleSections(rendered);
  },
};

return view.extend(EntryPoint);
