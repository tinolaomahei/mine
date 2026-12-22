# Releases

Each major version of mine is named after a native tree. Minor versions and patches keep their major's tree, so all of 1.x is Mānuka.

Every release gets a graphic. The tree's name is on it, with the trunk drawn as rings: one pink ring for each major version so far (each one in `trees.json` up to this one), and a fine growth line inside the current ring for each minor release. The flower or seed of that version's tree sits in the middle.

| Major | Tree |
| --- | --- |
| 1 | Mānuka |

## Making one

1. Add or check the tree for the major version in `trees.json`.
2. Write the notes in `<version>.md`. Start them with the graphic from the repo, `![mine <version>, <tree>](https://raw.githubusercontent.com/tinolaomahei/mine/main/releases/<version>.png)`, so it shows while the release is still a draft too.
3. Draw the graphic from `desktop/`:

   ```
   pnpm exec electron scripts/release-art.cjs 1.0.0
   ```

   It writes `<version>.png` here, 2560×1280, which is also the size GitHub uses for social previews.

Animations for the notes live in `media/`. Each one is an HTML page with a `frameAt(seconds)` timeline, so you can open it in a browser to watch it, and render it to a GIF and an MP4 with ffmpeg on your PATH:

```
pnpm exec electron scripts/release-media.cjs widgets
```
