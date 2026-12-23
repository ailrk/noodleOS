# syntax=docker/dockerfile:1
#
# noodleOS in a container: the server, and the storage plugins that come with
# it (each a program of its own, as everywhere else).
#
#   docker build -t noodleos .                                   # the server and every plugin
#   docker build -t noodleos --build-arg PLUGINS="s3 webdav" .   # the server and these
#   docker build -t noodleos --build-arg PLUGINS="" .            # the server alone
#
# Which of the plugins in the image a container starts, and with what, is
# docker/entrypoint.sh's to say (NOODLEOS_PLUGINS, and doc/docker.md).

# ---- Build: Nix builds each program; what they need to run is gathered -------
FROM nixos/nix:latest AS build

# The plugins to put in the image: any of s3, gcs, webdav, sftp, gdrive, onenote, smb, nfs, dropbox.
ARG PLUGINS="s3 gcs webdav sftp gdrive onenote smb nfs dropbox"

WORKDIR /src
COPY . .

RUN set -eu; \
    # (The auth plugins always come along: they're small, and only run where a config names them.)
    wanted=".#noodleos .#noodleos-auth-ldap .#noodleos-auth-htpasswd .#noodleos-auth-oidc"; \
    for plugin in $PLUGINS; do wanted="$wanted .#noodleos-$plugin"; done; \
    nix --extra-experimental-features "nix-command flakes" build --no-link --print-out-paths $wanted > /tmp/built; \
    mkdir -p /image/nix/store /image/usr/local/bin; \
    # Each program, with everything in the store it runs with (the SFTP plugin's ssh among it).
    cp -a $(nix-store --query --requisites $(cat /tmp/built)) /image/nix/store/; \
    for out in $(cat /tmp/built); do ln -s "$out"/bin/* /image/usr/local/bin/; done

# ---- Run: a small base for certificates and time zones; the programs bring the rest
FROM alpine:3.21

RUN apk add --no-cache ca-certificates tzdata

COPY --from=build /image/ /
COPY docker/entrypoint.sh /usr/local/bin/noodleos-entrypoint

# What noodleOS keeps (settings made in the UI, sessions, the index of names),
# and its home: where the SFTP plugin's ssh looks for keys and known hosts,
# and the S3 plugin for AWS's config files.
ENV NOODLEOS_PORT=8080 \
    NOODLEOS_STATE=/data/noodleos.db \
    HOME=/data
VOLUME /data
EXPOSE 8080

# It's well when it answers.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD wget -q -O /dev/null "http://127.0.0.1:${NOODLEOS_PORT}/login" || exit 1

ENTRYPOINT ["/usr/local/bin/noodleos-entrypoint"]
