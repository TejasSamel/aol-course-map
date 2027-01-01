(() => {
  "use strict";
  const root = document.getElementById("coursePandaInstall");
  const action = document.getElementById("cpInstallAction");
  const help = document.getElementById("cpInstallHelp");
  if (!root || !action || !help) return;
  const mobile = matchMedia("(max-width: 767px) and (pointer: coarse)");
  const standalone = matchMedia("(display-mode: standalone)");
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  let promptEvent = null, installed = false;
  const sync = () => {
    root.hidden = !mobile.matches || standalone.matches || navigator.standalone === true || installed || !(ios || promptEvent);
  };
  window.addEventListener("beforeinstallprompt", event => {
    if (!mobile.matches || standalone.matches || navigator.standalone === true) return;
    event.preventDefault();
    promptEvent = event;
    sync();
  });
  window.addEventListener("appinstalled", () => { installed = true; promptEvent = null; sync(); });
  action.addEventListener("click", async () => {
    if (promptEvent) {
      const event = promptEvent;
      promptEvent = null;
      action.disabled = true;
      try {
        await event.prompt();
        const choice = await event.userChoice;
        if (choice.outcome === "accepted") installed = true;
      } catch (_) {
        help.textContent = "Open your browser menu and choose Install app or Add to Home Screen.";
        help.hidden = false;
      } finally { action.disabled = false; sync(); }
    } else if (ios) {
      help.textContent = "Open in Safari, tap Share, then Add to Home Screen.";
      help.hidden = !help.hidden;
    }
  });
  mobile.addEventListener?.("change", sync);
  standalone.addEventListener?.("change", sync);
  sync();
})();
