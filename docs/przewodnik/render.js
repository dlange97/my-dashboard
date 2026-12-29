// Renders przewodnik.html to ../MyDashboard-przewodnik.pdf with Playwright (run in a Playwright container):
//   docker run --rm -v <repo>/docs:/docs mcr.microsoft.com/playwright:v1.49.1-noble sh -c \
//     "npm i --prefix /tmp/pw playwright@1.49.1 && node /docs/przewodnik/build-html.js && NODE_PATH=/tmp/pw/node_modules node /docs/przewodnik/render.js"
const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto("file://" + __dirname + "/przewodnik.html", { waitUntil: "load" });
  const overflow = await page.$$eval(".page", (pages) =>
    pages.map((p, i) => [i + 1, Math.round(Math.max(...[...p.children].map((c) => c.getBoundingClientRect().bottom)) - p.getBoundingClientRect().bottom)]).filter(([, d]) => d > -30));
  console.log("pages near/over bottom [page, px]:", JSON.stringify(overflow));
  await page.pdf({ path: __dirname + "/../MyDashboard-przewodnik.pdf", printBackground: true, preferCSSPageSize: true });
  await browser.close();
})();
