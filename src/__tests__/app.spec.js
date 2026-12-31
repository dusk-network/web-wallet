import { existsSync, readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";

const name = "Dusk Web Wallet";
const site = "https://apps.dusk.network/";
const pages = [{ file: "src/app.html", base: "%sveltekit.assets%" }];

if (existsSync("build/index.html")) {
  const { settings } = JSON.parse(
    readFileSync("build/build-manifest.json", "utf8"),
  );
  pages.push({ file: "build/index.html", base: settings.VITE_BASE_PATH ?? "" });
}

describe.each(pages)("$file", ({ file, base }) => {
  const { head } = new DOMParser().parseFromString(
    readFileSync(file, "utf8"),
    "text/html",
  );

  /** @param {string} selector */
  function one(selector) {
    const matches = head.querySelectorAll(selector);
    expect(matches, selector).toHaveLength(1);
    return matches[0];
  }

  it("identifies the web wallet at the site root", () => {
    const schema = one('script[type="application/ld+json"]');
    expect(JSON.parse(schema.textContent ?? "")).toStrictEqual({
      "@context": "https://schema.org",
      "@type": "WebSite",
      "@id": site + "#website",
      name,
      alternateName: ["Dusk Wallet", "apps.dusk.network"],
      url: site,
      inLanguage: "en",
      publisher: { "@id": "https://dusk.network/#organization" },
    });
  });

  it("uses the same wallet name, description and image for link previews", () => {
    const description = one('meta[name="description"]').getAttribute("content");
    const alt = one('meta[property="og:image:alt"]').getAttribute("content");
    const url = site + "wallet/";

    expect(one("title").textContent).toBe(name);
    expect(one('link[rel="canonical"]').getAttribute("href")).toBe(url);
    expect(description).toMatch(/\S/);
    expect(alt).toContain(name);
    const preview = { title: name, description, image: url + "social.png" };
    const og = { ...preview, type: "website", site_name: name, url };
    const twitter = {
      ...preview,
      card: "summary_large_image",
      site: "@DuskFoundation",
      "image:alt": alt,
    };

    for (const [key, value] of Object.entries(og)) {
      expect(one(`meta[property="og:${key}"]`).getAttribute("content")).toBe(
        value,
      );
    }
    for (const [key, value] of Object.entries(twitter)) {
      expect(one(`meta[name="twitter:${key}"]`).getAttribute("content")).toBe(
        value,
      );
    }
  });

  it("links all four icons under the app's base path", () => {
    const links = head.querySelectorAll(
      'link[rel="icon"], link[rel="apple-touch-icon"]',
    );
    expect(
      Array.from(links, (link) =>
        ["rel", "href", "sizes", "type"].map((key) => link.getAttribute(key)),
      ),
    ).toEqual([
      ["icon", base + "/favicon.ico", "32x32", null],
      ["icon", base + "/favicon.png", "48x48", "image/png"],
      ["icon", base + "/favicon.svg", "any", "image/svg+xml"],
      ["apple-touch-icon", base + "/apple-touch-icon.png", "180x180", null],
    ]);
  });
});

it("ships a multi-size ICO", () => {
  const ico = readFileSync("static/favicon.ico");
  expect(ico.toString("hex", 0, 6)).toBe("000001000300");
  expect([ico[6], ico[22], ico[38]]).toEqual([16, 32, 48]);
});

it.each([
  ["favicon.png", 48],
  ["apple-touch-icon.png", 180],
])("ships %s at the declared size", (file, size) => {
  const png = readFileSync("static/" + file);
  expect(png.toString("hex", 0, 8)).toBe("89504e470d0a1a0a");
  expect(png.readUInt32BE(16)).toBe(size);
  expect(png.readUInt32BE(20)).toBe(size);
});

it("keeps the PNG mark dark on a light disc", () => {
  // This PNG has one IDAT chunk with unfiltered RGBA rows. Sample the
  // solid disc and mark across the middle, away from antialiased edges.
  const favicon = readFileSync("static/favicon.png");
  const pixels = inflateSync(favicon.subarray(favicon.indexOf("IDAT") + 4));
  const row = 24 * (1 + 48 * 4);
  expect(pixels[row]).toBe(0);
  expect(pixels.readUInt32BE(row + 1 + 4 * 4)).toBe(0xe2dfe9ff);
  expect(pixels.readUInt32BE(row + 1 + 24 * 4)).toBe(0x101010ff);
});

it("keeps the SVG mark dark on a light disc in every color scheme", () => {
  const source = readFileSync("static/favicon.svg", "utf8");
  const svg = new DOMParser().parseFromString(source, "image/svg+xml");
  expect(svg.querySelector("circle")?.getAttribute("fill")).toBe("#E2DFE9");
  expect(svg.querySelector("path")?.getAttribute("fill")).toBe("#101010");
  expect(source).not.toMatch(/prefers-color-scheme|mix-blend-mode/i);
});
