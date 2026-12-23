# noodleos-sidecar-contract

What every storage must do, as one test all of them run.

It makes random runs of writes, new folders, renames, moves and deletes, and checks after
each step that the storage holds exactly what a plain map would. A failing run is shrunk
to the few commands that show the problem.

Every storage plugin's test suite calls `Contract.holds`; noodleOS runs it against its own
folder storage and against a plugin through the real protocol. It is a test library only:
nothing that ships depends on it.
