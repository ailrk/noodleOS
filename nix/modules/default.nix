self: { config, lib, pkgs, ...}:
let
  cfgs = config.services.noodleos;
in
{
  options.services.noodleos =
  let
    optional = description: lib.mkOption { type = lib.types.nullOr lib.types.str; default = null; inherit description; };

    # The options of a storage plugin that comes with noodleos: whether it's
    # used, the package it's from, the variables of `environment` it's given
    # (besides those its targets name), and its targets.
    pluginOptions = { name, package, target, targetsDescription, env ? [] }: {
      enable = lib.mkEnableOption "${name} targets (the ${package} backend plugin)";

      package = lib.mkOption {
        type = lib.types.package;
        default = self.packages.${pkgs.stdenv.hostPlatform.system}.${package};
        description = "The ${package} package.";
      };

      env = lib.mkOption {
        type = lib.types.listOf lib.types.str;
        default = env;
        description = "Environment variables passed to the plugin (it sees only these, those its targets name, PATH and HOME).";
      };

      targets = lib.mkOption {
        default = [];
        description = targetsDescription;
        type = lib.types.listOf (lib.types.submodule { options = target; });
      };
    };

    # The options of a kind of auth plugin that comes with noodleos: any
    # number of them, each by the name its users are bound to.
    authOptions = { package, description, options }: lib.mkOption {
      default = {};
      inherit description;
      type = lib.types.attrsOf (lib.types.submodule {
        options = options // {
          package = lib.mkOption {
            type = lib.types.package;
            default = self.packages.${pkgs.stdenv.hostPlatform.system}.${package};
            description = "The ${package} package.";
          };
        };
      });
    };

    submodule = { config, ... }:
    {
      options = {
        enable = lib.mkOption {
          type = lib.types.bool;
          default = false;
          description = ''
            Enable noodleos
          '';
        };

        fs = lib.mkOption {
          type = lib.types.listOf lib.types.path;
          default = [];
          description = ''
            List of local file system paths to serve.
          '';
        };

        port = lib.mkOption {
          type = lib.types.int;
          default = 5000;
          description = ''
            Port to serve
          '';
        };

        readonly = lib.mkOption {
          type = lib.types.bool;
          default = false;
          description = ''
            Enable read-only mode
          '';
        };

        theme = lib.mkOption {
          type = lib.types.nullOr lib.types.str;
          default = null;
          description = ''
            noodleOS theme. Possible themes: [dark, light]
          '';
        };

        environment = lib.mkOption {
          type = lib.types.nullOr (lib.types.either lib.types.str lib.types.path);
          default = null;
          description = ''
            Path to the environment variable file. This file will be used on the systemd service.
            What a backend plugin needs from it (the S3 plugin's AWS_ACCESS_KEY_ID and the rest,
            say) is named in that plugin's `env`, in the config file.
          '';
        };

        configFile = lib.mkOption {
          type = lib.types.nullOr lib.types.path;
          default = null;
          description = ''
            Path to the main toml config file.
          '';
        };

        extraConfigs = lib.mkOption {
          type = lib.types.listOf lib.types.path;
          default = [];
          description = ''
            Additional toml config files to load after configFile.
            Later files override scalar fields; list fields (targets, plugin_js, etc.) concatenate.
          '';
        };

        plugins = lib.mkOption {
          default = [];
          type = lib.types.listOf lib.types.path;
          description = ''
            JavaScript plugin files, loaded by every page (the config's plugin_js).
          '';
        };

        backendPlugins = lib.mkOption {
          default = [];
          description = ''
            Other backend plugins: programs noodleos starts to serve more kinds of storage,
            each adding a target type (see the README's "Backend plugins"). The ones that
            come with noodleos have options of their own (gdrive, onenote, dropbox, s3, gcs, webdav, sftp, smb, nfs).
            Targets of these types go in configFile or extraConfigs.
          '';
          type = lib.types.listOf (lib.types.submodule {
            options = {
              type = lib.mkOption { type = lib.types.str; description = "The [[target]] type it provides."; };
              command = lib.mkOption { type = lib.types.listOf lib.types.str; description = "The program and its arguments."; };
              env = lib.mkOption {
                type = lib.types.listOf lib.types.str;
                default = [];
                description = "Environment variables passed to it (it sees only these, PATH and HOME).";
              };
            };
          });
        };

        authPlugins = lib.mkOption {
          default = [];
          description = ''
            Other auth plugins: programs that say who someone is, for noodleos
            (see the README's "Auth plugins"). The ones that come with noodleos
            have options of their own: `auth.ldap`, `auth.htpasswd`, `auth.oidc`.
          '';
          type = lib.types.listOf (lib.types.submodule {
            options = {
              name = lib.mkOption { type = lib.types.str; description = "What the users made through it are bound to."; };
              command = lib.mkOption { type = lib.types.listOf lib.types.str; description = "The program and its arguments."; };
              env = lib.mkOption {
                type = lib.types.listOf lib.types.str;
                default = [];
                description = "Variables of `environment` passed to it (it sees only these, PATH and HOME).";
              };
            };
          });
        };

        # The storage plugins that come with noodleos. Each is enabled the same
        # way: `<name>.enable`, its targets in `<name>.targets`. (Any other
        # backend plugin goes in `backendPlugins`, its targets in a config file.)
        gdrive = pluginOptions {
          name = "Google Drive";
          package = "noodleos-gdrive";
          targetsDescription = ''
            Google Drive targets. Make a credentials file with
            `noodleos-gdrive login CLIENT.json OUT` (a person's Drive), or use a
            service account key. Keep it out of the Nix store: give its path as a string.
          '';
          target = {
            credentials = lib.mkOption { type = lib.types.str; description = "Path to the credentials file (authorized_user or service_account)."; };
            folder = optional "A folder's link or id to serve; default all of My Drive.";
            sharedDrive = optional "A shared drive's link or id to serve.";
            subject = optional "Service accounts with domain-wide delegation: the user to act as.";
            trash = lib.mkOption { type = lib.types.bool; default = true; description = "Deleting moves files to Drive's trash, rather than deleting them for good."; };
          };
        };

        s3 = pluginOptions {
          name = "S3 bucket";
          package = "noodleos-s3";
          env = [ "AWS_ACCESS_KEY_ID" "AWS_SECRET_ACCESS_KEY" "AWS_SESSION_TOKEN" "AWS_ENDPOINT_URL" "AWS_REGION" "AWS_DEFAULT_REGION" ];
          targetsDescription = ''
            Buckets. The credentials (and AWS_ENDPOINT_URL, for R2, MinIO and the
            like) come from `environment`. Others' changes to a bucket are known
            at once where its events are sent somewhere: one of eventsQueue (AWS),
            cloudflareQueue (R2) or webhookTokenEnv (MinIO, Ceph); see the README.
          '';
          target = {
            bucket = lib.mkOption { type = lib.types.str; description = "The bucket's name."; };
            eventsQueue = optional "AWS: the URL of an SQS queue the bucket's events go to.";
            cloudflareQueue = optional "R2: the Cloudflare Queue the bucket's events go to: its name or id (after <account id>/ where the account isn't the one in AWS_ENDPOINT_URL).";
            cloudflareTokenEnv = optional "R2: the variable (in `environment`) with the API token for that queue; default CLOUDFLARE_API_TOKEN.";
            webhookTokenEnv = optional "MinIO, Ceph: the variable (in `environment`) with the token events sent to the target's webhook come with.";
          };
        };

        gcs = pluginOptions {
          name = "Google Cloud Storage bucket";
          package = "noodleos-gcs";
          env = [ "GOOGLE_APPLICATION_CREDENTIALS" ];
          targetsDescription = ''
            Cloud Storage buckets, as a service account: its key file is each
            target's `credentials`, or the one GOOGLE_APPLICATION_CREDENTIALS
            (in `environment`) names. Keep it out of the Nix store.
          '';
          target = {
            bucket = lib.mkOption { type = lib.types.str; description = "The bucket's name."; };
            credentials = optional "Path to the service account's key file.";
            subscription = optional "A Pub/Sub subscription the bucket's notifications go to (projects/…/subscriptions/…): others' changes are then known at once.";
          };
        };

        onenote = pluginOptions {
          name = "OneNote";
          package = "noodleos-onenote";
          targetsDescription = ''
            OneNote notebooks, signed in to from noodleOS (an admin clicks the
            target) as an app registered in Microsoft Entra.
          '';
          target = {
            clientId = lib.mkOption { type = lib.types.str; description = "The app's Application (client) ID."; };
            tenant = optional "common, consumers, organizations, or a tenant's id; default common.";
            clientSecretEnv = optional "The variable (in `environment`) with the app's client secret, if it has one.";
          };
        };

        dropbox = pluginOptions {
          name = "Dropbox";
          package = "noodleos-dropbox";
          targetsDescription = ''
            Dropboxes, signed in to from noodleOS (an admin clicks the target)
            as an app made in Dropbox's App Console.
          '';
          target = {
            appKey = lib.mkOption { type = lib.types.str; description = "The app's key."; };
            appSecretEnv = optional "The variable (in `environment`) with the app's secret, if it's to be sent.";
            folder = optional "A folder of the Dropbox to serve, e.g. /Photos; default all of it.";
          };
        };

        webdav = pluginOptions {
          name = "WebDAV";
          package = "noodleos-webdav";
          targetsDescription = "Folders on WebDAV servers. Passwords come from `environment`, never from here.";
          target = {
            url = lib.mkOption { type = lib.types.str; description = "The folder's address, e.g. https://cloud.example.com/remote.php/dav/files/alice."; };
            username = optional "Who to sign in as.";
            passwordEnv = optional "The variable (in `environment`) with the password; default NOODLEOS_WEBDAV_PASSWORD.";
          };
        };

        smb = pluginOptions {
          name = "SMB share";
          package = "noodleos-smb";
          targetsDescription = "Shares on Windows machines, Samba servers and NAS boxes. Passwords come from `environment`, never from here.";
          target = {
            host = lib.mkOption { type = lib.types.str; description = "The server: its name, or its address."; };
            share = lib.mkOption { type = lib.types.str; description = "The share's name."; };
            folder = optional "A folder in the share to serve; default all of it.";
            username = optional "Who to sign in as: user, or DOMAIN\\user. Default a guest.";
            passwordEnv = optional "The variable (in `environment`) with the password; default NOODLEOS_SMB_PASSWORD.";
            port = lib.mkOption { type = lib.types.nullOr lib.types.port; default = null; description = "The port; default 445."; };
          };
        };

        nfs = pluginOptions {
          name = "NFS export";
          package = "noodleos-nfs";
          targetsDescription = ''
            Folders other machines export over NFS (version 3). The server must
            take calls from ports above 1023 (the export's `insecure` option).
          '';
          target = {
            host = lib.mkOption { type = lib.types.str; description = "The server: its name, or its address."; };
            export = lib.mkOption { type = lib.types.str; description = "The folder it exports, e.g. /srv/files."; };
            uid = lib.mkOption { type = lib.types.nullOr lib.types.int; default = null; description = "The user to act as there, by number; default the one noodleos runs as."; };
            gid = lib.mkOption { type = lib.types.nullOr lib.types.int; default = null; description = "The group to act as there; default the one noodleos runs as."; };
            port = lib.mkOption { type = lib.types.nullOr lib.types.port; default = null; description = "Where its NFS listens; default as its port mapper says, or 2049."; };
            mountPort = lib.mkOption { type = lib.types.nullOr lib.types.port; default = null; description = "Where its MOUNT service listens; default as its port mapper says."; };
          };
        };

        sftp = pluginOptions {
          name = "SFTP";
          package = "noodleos-sftp";
          targetsDescription = ''
            Folders on machines reached over SSH, signed in to by key (the
            service's user's keys and known hosts, or `identity`). The package
            brings its own `ssh`.
          '';
          target = {
            host = lib.mkOption { type = lib.types.str; description = "The machine, or a Host from the service user's ~/.ssh/config."; };
            user = optional "The user there; default as ssh would.";
            port = lib.mkOption { type = lib.types.nullOr lib.types.port; default = null; description = "The port; default 22."; };
            folder = optional "The folder there; default the home folder.";
            identity = optional "A private key file, besides those ssh tries anyway. Keep it out of the Nix store: give its path as a string.";
          };
        };

        # The auth plugins that come with noodleos: ways to sign in. Each is
        # a set by name: the name is what the users made through it are bound
        # to. (Any other auth plugin goes in `authPlugins`.)
        auth = {
          ldap = authOptions {
            package = "noodleos-auth-ldap";
            description = "Sign in with a directory's passwords (OpenLDAP, Active Directory, FreeIPA): the README's \"LDAP\".";
            options = {
              url = lib.mkOption { type = lib.types.str; description = "The directory: ldaps://host[:port], or ldap://host[:port]."; };
              userDn = optional "Someone's DN, with {} where their name goes: \"uid={},ou=people,dc=example,dc=com\". This, or `base`.";
              base = optional "Instead of `userDn`: search under this DN for the one entry that has their name.";
              attribute = optional "With `base`: the attribute their name is in (default uid; Active Directory: sAMAccountName).";
              memberOf = optional "With `base`: only members of this group (its DN).";
              bindDn = optional "With `base`: who searches, where the directory doesn't let anyone.";
              bindPasswordEnv = optional "The variable of `environment` with that account's password (default NOODLEOS_LDAP_PASSWORD).";
              startTls = lib.mkOption { type = lib.types.bool; default = false; description = "Start TLS on an ldap:// connection."; };
              ca = optional "Trust these certificates (a PEM file) instead of the system's.";
              insecure = lib.mkOption { type = lib.types.bool; default = false; description = "Let passwords cross the network as they are."; };
              label = optional "What people see it called (default LDAP).";
            };
          };

          htpasswd = authOptions {
            package = "noodleos-auth-htpasswd";
            description = "Sign in with the passwords of an htpasswd file, as Apache and nginx keep them.";
            options = {
              file = lib.mkOption { type = lib.types.str; description = "The file. Keep it out of the Nix store: give its path as a string."; };
            };
          };

          oidc = authOptions {
            package = "noodleos-auth-oidc";
            description = "Sign in through Google, Microsoft, or any OpenID Connect provider: the README's \"Signing in through a provider\".";
            options = {
              provider = lib.mkOption {
                type = lib.types.str;
                description = "Which provider: \"google\", \"microsoft\" (with `tenant`), or its issuer's address (https://auth.example.com).";
              };
              tenant = optional "With provider \"microsoft\": the tenant's id or domain.";
              clientId = lib.mkOption { type = lib.types.str; description = "noodleos's id at the provider."; };
              redirectUri = lib.mkOption { type = lib.types.str; description = "Where the provider sends the browser back: https://<noodleos>/login/oidc/callback, as registered with it."; };
              clientSecretEnv = lib.mkOption {
                type = lib.types.str;
                default = "NOODLEOS_OIDC_CLIENT_SECRET";
                description = "The variable of `environment` with the client secret.";
              };
              unverifiedEmailOk = lib.mkOption { type = lib.types.bool; default = false; description = "Take an email the provider doesn't say it checked."; };
              label = optional "What the button on the login page says.";
              icon = optional "Its icon (a Boxicons class).";
            };
          };
        };

        package = lib.mkOption {
          type = lib.types.package;
          default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
        };
      };
    };
  in
    lib.mkOption {
      description = "Configure noodleos instances.";
      default = {};
      type = lib.types.attrsOf (lib.types.submodule submodule);
    };


  config = lib.mkIf (lib.any (cfg: cfg.enable) (lib.attrValues cfgs)) {
    systemd.services =
      let
        # The storage plugins that come with noodleos: for each, its program,
        # and how one of its targets is written in the config (a setting that's
        # null isn't written). `named`: the variables its targets name, which
        # it must be given too.
        shipped = cfg: [
          { type = "gdrive"; program = "noodleos-gdrive"; options = cfg.gdrive;
            named = _: [];
            settings = t: { inherit (t) credentials trash folder subject; shared_drive = t.sharedDrive; };
          }
          { type = "s3"; program = "noodleos-s3"; options = cfg.s3;
            named = t: [ (if t.cloudflareQueue != null && t.cloudflareTokenEnv == null then "CLOUDFLARE_API_TOKEN" else t.cloudflareTokenEnv) t.webhookTokenEnv ];
            settings = t: { inherit (t) bucket; events_queue = t.eventsQueue; cloudflare_queue = t.cloudflareQueue;
                            cloudflare_token_env = t.cloudflareTokenEnv; webhook_token_env = t.webhookTokenEnv; };
          }
          { type = "gcs"; program = "noodleos-gcs"; options = cfg.gcs;
            named = _: [];
            settings = t: { inherit (t) bucket credentials subscription; };
          }
          { type = "onenote"; program = "noodleos-onenote"; options = cfg.onenote;
            named = t: [ t.clientSecretEnv ];
            settings = t: { inherit (t) tenant; client_id = t.clientId; client_secret_env = t.clientSecretEnv; };
          }
          { type = "dropbox"; program = "noodleos-dropbox"; options = cfg.dropbox;
            named = t: [ t.appSecretEnv ];
            settings = t: { inherit (t) folder; app_key = t.appKey; app_secret_env = t.appSecretEnv; };
          }
          { type = "webdav"; program = "noodleos-webdav"; options = cfg.webdav;
            named = t: [ (if t.passwordEnv == null then "NOODLEOS_WEBDAV_PASSWORD" else t.passwordEnv) ];
            settings = t: { inherit (t) url username; password_env = t.passwordEnv; };
          }
          { type = "smb"; program = "noodleos-smb"; options = cfg.smb;
            named = t: [ (if t.username == null then null else if t.passwordEnv == null then "NOODLEOS_SMB_PASSWORD" else t.passwordEnv) ];
            settings = t: { inherit (t) host share folder username port; password_env = t.passwordEnv; };
          }
          { type = "nfs"; program = "noodleos-nfs"; options = cfg.nfs;
            named = _: [];
            settings = t: { inherit (t) host export uid gid port; mount_port = t.mountPort; };
          }
          { type = "sftp"; program = "noodleos-sftp"; options = cfg.sftp;
            named = _: [];
            settings = t: { inherit (t) host user port folder identity; };
          }
        ];

        enabled = cfg: lib.filter (p: p.options.enable) (shipped cfg);

        # The auth plugins that come with noodleos, as `authPlugins` has them:
        # each one's program with what it was told, and the variables it needs.
        shippedAuth = cfg:
          let
            given = flag: v: lib.optionals (v != null) [ flag v ];
            set   = flag: on: lib.optional on flag;
          in
            lib.mapAttrsToList (name: a: {
              inherit name;
              command = [ "${a.package}/bin/noodleos-auth-ldap" a.url ]
                ++ given "--user-dn" a.userDn ++ given "--base" a.base ++ given "--attribute" a.attribute
                ++ given "--member-of" a.memberOf ++ given "--bind-dn" a.bindDn ++ given "--bind-password-env" a.bindPasswordEnv
                ++ set "--starttls" a.startTls ++ given "--ca" a.ca ++ set "--insecure" a.insecure ++ given "--label" a.label;
              env = lib.optional (a.bindDn != null) (if a.bindPasswordEnv == null then "NOODLEOS_LDAP_PASSWORD" else a.bindPasswordEnv);
            }) cfg.auth.ldap
            ++ lib.mapAttrsToList (name: a: {
              inherit name;
              command = [ "${a.package}/bin/noodleos-auth-htpasswd" a.file ];
              env = [];
            }) cfg.auth.htpasswd
            ++ lib.mapAttrsToList (name: a: {
              inherit name;
              command = [ "${a.package}/bin/noodleos-auth-oidc" ]
                ++ (if a.provider == "google" then [ "--google" ]
                    else if a.provider == "microsoft" then [ "--microsoft" (if a.tenant == null then throw "services.noodleos: auth.oidc.${name}: provider \"microsoft\" needs `tenant`" else a.tenant) ]
                    else [ a.provider ])
                ++ [ "--client-id" a.clientId "--redirect-uri" a.redirectUri "--client-secret-env" a.clientSecretEnv ]
                ++ set "--unverified-email-ok" a.unverifiedEmailOk ++ given "--label" a.label ++ given "--icon" a.icon;
              env = [ a.clientSecretEnv ];
            }) cfg.auth.oidc;

        authPluginsOf = cfg: cfg.authPlugins ++ shippedAuth cfg;

        # [[backend_plugin]] tables, and the targets of the plugins that come with noodleos.
        mkBackendsToml = cfg:
          let
            escape = s: lib.replaceStrings [ "\\" "\"" ] [ "\\\\" "\\\"" ] s;
            str = s: "\"${escape s}\"";
            list = xs: "[" + lib.concatMapStringsSep ", " str xs + "]";
            value = v: if lib.isBool v then lib.boolToString v else if lib.isInt v then toString v else str v;
            plugins = cfg.backendPlugins ++ map (p: {
              inherit (p) type;
              command = [ "${p.options.package}/bin/${p.program}" ];
              env = lib.unique (p.options.env ++ lib.filter (v: v != null) (lib.concatMap p.named p.options.targets));
            }) (enabled cfg);
            mkPlugin = p: ''

              [[backend_plugin]]
              type    = ${str p.type}
              command = ${list p.command}
              env     = ${list p.env}
            '';
            mkAuthPlugin = p: ''

              [[auth_plugin]]
              name    = ${str p.name}
              command = ${list p.command}
              env     = ${list p.env}
            '';
            mkTarget = p: t: ''

              [[target]]
              type = ${str p.type}
            '' + lib.concatStrings (lib.mapAttrsToList (k: v: lib.optionalString (v != null) "${k} = ${value v}\n") (p.settings t));
          in
            pkgs.writeText "noodleos-backends.toml"
              (lib.concatMapStrings mkPlugin plugins
               + lib.concatMapStrings mkAuthPlugin (authPluginsOf cfg)
               + lib.concatStrings (lib.concatMap (p: map (mkTarget p) p.options.targets) (enabled cfg)));

        mkService = name: cfg:
        let
          serviceName = "noodleos-" + name;
          port = builtins.toString cfg.port;
          backendsToml = mkBackendsToml cfg;
          configArgs =
               (if cfg.configFile != null then [ "--config=${cfg.configFile}" ] else [])
            ++ (map (f: "--config=${f}") cfg.extraConfigs)
            ++ (map (f: "--plugin-js=${f}") cfg.plugins)
            ++ (if cfg.backendPlugins != [] || authPluginsOf cfg != [] || enabled cfg != [] then [ "--config=${backendsToml}" ] else []);
        in
          lib.nameValuePair
            serviceName
            {
              wantedBy = [ "multi-user.target" ];
              after = [ "network.target" ];
              description = "Start ${serviceName}";
              path = [ pkgs.getent ];
              serviceConfig = {
                Type = "simple";
                EnvironmentFile = if cfg.environment == null then "" else cfg.environment;
                # The state file: Settings changes, sessions, share links, history.
                StateDirectory = serviceName;
                StateDirectoryMode = "0700";
                ExecStart = lib.escapeShellArgs ([
                  "${cfg.package}/bin/noodleos"
                  "--port" port
                  "--state" "/var/lib/${serviceName}/noodleos.db"
                ]
                # Unset, the theme is Settings' to choose (dark by default).
                ++ lib.optionals (cfg.theme != null) [ "--theme" cfg.theme ]
                ++ (if cfg.readonly then [ "--readonly" ] else [])
                ++ configArgs
                ++ (map (p: "--fs=${toString p}") cfg.fs)
                );
              };
            };
      in
      lib.mapAttrs' mkService cfgs ;
  };
}
