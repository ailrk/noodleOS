# Encrypt

Right-click a file and choose **Lock with a passphrase…**. It writes `name.locked` beside it and leaves the original, which you delete yourself once you're sure. **Unlock…** on a `.locked` file writes the file back.

AES-256-GCM, with the key made from the passphrase by PBKDF2 (SHA-256, 600,000 rounds). It all happens in the page, so the passphrase and the unlocked bytes never go to the server on the way. There's no recovery: a forgotten passphrase means a lost file.
