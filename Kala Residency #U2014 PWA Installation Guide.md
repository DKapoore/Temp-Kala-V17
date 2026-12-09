# Kala Residency — PWA Installation Guide

## What is a PWA?
A **Progressive Web App (PWA)** allows your website to be installed on your mobile phone just like a regular app (APK). Once installed:
- It appears on your **Home Screen** with an icon.
- It opens in **Full Screen** (no URL bar, no browser buttons).
- It feels and works like a native mobile app.

---

## How to Install on Mobile

### For Android (Chrome)
1. Open the Admin Panel URL in **Chrome**.
2. You will see an **"Install App"** button near the logout button. Click it.
3. If you don't see the button, click the **three dots (⋮)** in the top right corner of Chrome.
4. Select **"Install app"** or **"Add to Home screen"**.
5. The Kala Residency icon will now appear on your home screen.

### For iPhone (Safari)
1. Open the Admin Panel URL in **Safari**.
2. Tap the **Share button** (the square with an arrow pointing up at the bottom of the screen).
3. Scroll down and tap **"Add to Home Screen"**.
4. Tap **"Add"** in the top right corner.
5. The app will now appear on your iPhone home screen without the browser URL bar.

---

## Technical Updates in v11 (PWA Edition)

1. **`manifest.html`**: Contains the app name, colors, and icons for mobile installation.
2. **`service_worker.html`**: Handles background caching to make the app load faster.
3. **`code.gs.js`**: Updated to serve the manifest and service worker files.
4. **`admin.html`**: Added meta tags for full-screen mode and installation logic.

---

## Deployment Steps

1. **Upload Files**: Replace your existing `code.gs.js`, `admin.html`, and `index.html` with the new versions.
2. **Add New Files**: Create two new HTML files in your Apps Script project:
   - `manifest.html` (Copy content from the provided file)
   - `service_worker.html` (Copy content from the provided file)
3. **Re-deploy**: Click **Deploy** -> **New Deployment** to apply the changes.

---

## Why use PWA instead of APK?
- **No Download Needed**: Users don't need to download a heavy APK file.
- **Auto-Updates**: Every time you change the code in Apps Script, the app updates automatically for everyone.
- **Secure**: Runs inside the secure browser environment but looks like a native app.
- **Universal**: Works on both Android and iPhone.
