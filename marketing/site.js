// Accessible mobile navigation; no tracking, storage, or network requests.
const menu = document.querySelector(".menu-toggle");
const nav = document.querySelector("#main-navigation");
if (menu && nav) {
  const close = () => {
    nav.classList.remove("is-open");
    menu.setAttribute("aria-expanded", "false");
    menu.setAttribute("aria-label", "Open navigation");
  };
  menu.addEventListener("click", () => {
    const open = menu.getAttribute("aria-expanded") !== "true";
    nav.classList.toggle("is-open", open);
    menu.setAttribute("aria-expanded", String(open));
    menu.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
  });
  nav.addEventListener("click", (event) => {
    if (event.target.closest("a")) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
}
document.addEventListener("click", event => {
  if (event.target.closest('a[href="#install"]')) document.querySelector("#install").open = true;
  if (nav && menu && !nav.contains(event.target) && !menu.contains(event.target) && nav.classList.contains("is-open")) menu.click();
});
function showInstallHelp() {
  if (location.hash === "#install") document.querySelector("#install").open = true;
}
window.addEventListener("hashchange", showInstallHelp);
showInstallHelp();
