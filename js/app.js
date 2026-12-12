// App shell: offline cache (service worker) and the "Install app" button.
(function () {
  // Service workers only run on https or localhost; on a plain-http LAN address the
  // page still works, it just can't be installed or used offline.
  if ("serviceWorker" in navigator && window.isSecureContext)
    navigator.serviceWorker.register("sw.js").catch(() => {});

  const btn = document.getElementById("install");
  let prompt = null;
  window.addEventListener("beforeinstallprompt", e => {
    e.preventDefault(); prompt = e; btn.style.display = "inline-block";
  });
  btn.addEventListener("click", async () => {
    if (!prompt) return;
    prompt.prompt(); await prompt.userChoice; prompt = null; btn.style.display = "none";
  });
  window.addEventListener("appinstalled", () => { btn.style.display = "none"; });
})();
