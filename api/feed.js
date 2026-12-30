// Live product feed for Meta Commerce Manager (catalogue "schiefewelt shop").
// Reads the shop's products from Wix as an anonymous visitor and returns CSV,
// so new products, prices and stock show up without rebuilding the site.

const CLIENT_ID = "6cd45a29-e3a2-430b-91c6-37c7dd9e8f87"; // public Wix Headless client id
const API = "https://www.wixapis.com";
const SITE = "https://www.schiefewelt.com";
const HEADER = ["id", "item_group_id", "title", "description", "availability", "condition", "price", "link", "image_link", "brand"];

async function call(path, token, body) {
  const res = await fetch(API + path, {
    method: body ? "POST" : "GET",
    headers: Object.assign({ "Content-Type": "application/json" }, token ? { Authorization: token } : {}),
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(path + " " + res.status + " " + (await res.text()).slice(0, 300));
  return res.json();
}

function text(html) {
  return String(html || "")
    .replace(/<\/p>\s*<p>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function image(media) {
  const img = media && (media.image || (media.main && media.main.image));
  if (!img || !img.url) return "";
  const base = String(img.id || "image").split("~")[0];
  return img.url + "/v1/fit/w_1200,h_1200,q_85/" + base + ".jpg";
}

function cell(v) {
  const s = String(v == null ? "" : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

async function rows() {
  const auth = await call("/oauth2/token", null, { clientId: CLIENT_ID, grantType: "anonymous" });
  const token = auth.access_token;

  const list = [];
  let cursor = null;
  do {
    const page = await call("/stores/v3/products/query", token, {
      query: { cursorPaging: cursor ? { limit: 100, cursor } : { limit: 100 } },
    });
    list.push(...(page.products || []));
    cursor = page.pagingMetadata && page.pagingMetadata.hasNext ? page.pagingMetadata.cursors.next : null;
  } while (cursor);

  const visible = list.filter((p) => p.visible !== false);
  const full = await Promise.all(
    visible.map((p) =>
      call("/stores/v3/products/" + p.id + "?fields=PLAIN_DESCRIPTION&fields=VARIANT_OPTION_CHOICE_NAMES&fields=CURRENCY", token)
        .then((r) => r.product)
    )
  );

  const out = [];
  for (const p of full) {
    const variants = ((p.variantsInfo && p.variantsInfo.variants) || []).filter((v) => v.visible !== false);
    const name = String(p.name || "").replace(/\(original\)\s*$/, "(original painting)");
    const description = text(p.plainDescription) || name;
    const link = SITE + "/product.html?slug=" + encodeURIComponent(p.slug);
    const currency = p.currency || "EUR";
    for (const v of variants) {
      const choice = (v.choices || [])
        .map((c) => c.optionChoiceNames && c.optionChoiceNames.choiceName)
        .filter(Boolean)
        .join(", ");
      const amount = v.price && v.price.actualPrice && v.price.actualPrice.amount;
      if (!amount) continue;
      out.push([
        v.sku || v.id,
        variants.length > 1 ? p.id : "",
        choice ? name + " – " + choice : name,
        description,
        v.inventoryStatus && v.inventoryStatus.inStock === false ? "out of stock" : "in stock",
        "new",
        Number(amount).toFixed(2) + " " + currency,
        link,
        image(v.media) || image(p.media),
        "schiefewelt",
      ]);
    }
  }
  return out;
}

module.exports = async (req, res) => {
  try {
    const data = await rows();
    if (!data.length) throw new Error("no products returned");
    const csv = [HEADER].concat(data).map((r) => r.map(cell).join(",")).join("\n") + "\n";
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Cache-Control", "public, s-maxage=900, stale-while-revalidate=86400");
    res.status(200).send(csv);
  } catch (err) {
    // An error status makes Meta keep the previous catalogue instead of emptying it.
    res.setHeader("Cache-Control", "no-store");
    res.status(502).send("feed error: " + String(err && err.message ? err.message : err));
  }
};
