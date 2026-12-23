# noodleOS for a Linux machine that has no Nix: one folder to unpack and run
# from, with every program (the server and the plugins) and the libraries
# they're linked to beside them.
#
#   bin/      what's run: a small script for each program
#   libexec/  the programs themselves
#   lib/      their libraries, and the loader that goes with those
#
# The programs are linked against this build's own C library, not the
# machine's, so they're started through the loader that came along (the
# scripts in bin/ do it): any x86-64 Linux will do, whatever it has installed.
# What they use of the machine is what they run (`ssh`, for the SFTP plugin)
# and its certificates (/etc/ssl).
{ lib, runCommand, glibc, version, programs }:
let name = "noodleos-${version}-linux-x86_64";
in runCommand name { nativeBuildInputs = [ glibc.bin ]; } ''
  dest=$out/${name}
  mkdir -p $dest/bin $dest/libexec $dest/lib

  for program in ${lib.concatMapStringsSep " " (p: "${p}/bin/*") programs}; do
    cp -L "$program" $dest/libexec/
    chmod u+w $dest/libexec/$(basename "$program")
    # Everything it's linked to, as the loader would find it here.
    ldd "$program" | sed -n 's|.* => \(/[^ ]*\) .*|\1|p' | while read -r library; do
      cp -Ln "$library" $dest/lib/
    done
  done
  # (The loader, if no program's list had it already.)
  cp -Ln ${glibc}/lib/ld-linux-x86-64.so.2 $dest/lib/
  chmod -R u+w $dest/lib

  for program in $dest/libexec/*; do
    cat > $dest/bin/$(basename "$program") <<'SCRIPT'
#!/bin/sh
# Starts the program of this name with the libraries that came with it.
here=$(dirname "$(readlink -f "$0")")/..
exec "$here/lib/ld-linux-x86-64.so.2" --library-path "$here/lib" --argv0 "$0" "$here/libexec/$(basename "$0")" "$@"
SCRIPT
    chmod +x $dest/bin/$(basename "$program")
  done

  cp ${../LICENSE} $dest/LICENSE
  cp ${./release-README.md} $dest/README.md

  cd $out
  tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='1970-01-01' -czf ${name}.tar.gz ${name}
  sha256sum ${name}.tar.gz > ${name}.tar.gz.sha256
  rm -r ${name}
''
