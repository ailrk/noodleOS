# Chess

Chess for two, at one board. Open it from Home, take a side ("Play white", "Play black"),
and play: click a piece, then where it goes. Legal squares are marked.

- To castle, click the king and then either the square it lands on or the rook.
- A pawn reaching the last rank asks what it becomes.
- Beside each side are the pieces it has taken and how many points it's ahead.
- Checkmate, stalemate, threefold repetition, the fifty-move rule and bare kings end the game.

The game is kept in the window, so it's the same on every tab and device and for everyone
in the room. Anyone can watch; only whoever holds a side can move it.

Its output is the game as JSON after every move (`{ game: 'chess', san: [...], result, status }`),
for another window to read.
