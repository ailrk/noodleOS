"""What a synced folder holds, for the tests to compare two sides by: its
files with their SHA-256 (`sums`), or its folders (`dirs`). The program's own
folder in it (.noodle-sync) is left out. One line each, sorted by path."""
import hashlib, os, sys

what, top = sys.argv[1], sys.argv[2]
lines = []
for folder, folders, files in os.walk(top):
    folders[:] = [d for d in folders if not (folder == top and d == ".noodle-sync")]
    here = os.path.relpath(folder, top).replace(os.sep, "/")
    if what == "dirs":
        lines.append(here)
    else:
        for name in files:
            path = os.path.join(folder, name)
            if os.path.islink(path):
                continue
            with open(path, "rb") as f:
                lines.append(hashlib.sha256(f.read()).hexdigest() + "  " + ("" if here == "." else here + "/") + name)
sys.stdout.buffer.write(("\n".join(sorted(lines)) + "\n").encode("utf-8", "surrogateescape"))
