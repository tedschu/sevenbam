# Members card contrast regression

Use a sample league with an active season, an organizer who plays and a second regular player who is outside the substitute pool.

1. In dark mode, open the league as the organizer and select Members.
2. Check both Regular player and Substitute pool on each row. Both labels should use the same light text color as the member name. Previously the labels stayed navy against the dark card.
3. On the second row, verify that the disabled Regular player switch looks muted and its label remains fully readable.
4. Switch to light mode. Both labels should be dark on white.
5. Check that the explanation of the shared seat appears below Create shared registration. Open the picker and cancel. The explanation should return and the roster should be unchanged.
