# noodleos-oauth

Shared code for plugins that talk to a web service on someone's behalf. It is a library,
not a plugin, and has nothing to do with who may use noodleOS.

- `NoodleOS.OAuth.SignIn`: the browser sign-in (authorization code with PKCE).
- `NoodleOS.OAuth.Tokens`: an access token kept fresh.
- `NoodleOS.OAuth.Http`: API calls with retries and readable errors.
- `NoodleOS.OAuth.Google`: Google credentials (a user's, or a service account's).
- `NoodleOS.OAuth.Resumable`: Google's resumable upload.

Used by the Drive, Cloud Storage, OneNote and Dropbox storage plugins, and by the OpenID
Connect auth plugin.
