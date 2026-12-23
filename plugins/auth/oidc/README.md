# noodleos-auth-oidc

Signs people in through Google, Microsoft, or any OpenID Connect provider (Authelia,
Authentik, Keycloak). An auth plugin of the redirect kind: a button on the login page
sends the browser to the provider.

Who someone is, to noodleOS, is the email the provider reports and has verified. The
provider's token is checked before anything is believed.

```toml
[[auth_plugin]]
name    = "google"
command = ["noodleos-auth-oidc", "--google", "--client-id", "…",
           "--redirect-uri", "https://files.example.com/login/oidc/callback"]
env     = ["NOODLEOS_OIDC_CLIENT_SECRET"]
```

Build: `nix build .#noodleos-auth-oidc` or `cabal build noodleos-auth-oidc`.
Options: the main README, [Signing in through a provider](../../../doc/login.md#signing-in-through-a-provider).
