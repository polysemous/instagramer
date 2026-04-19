# Video Downloader

A simple web app that accepts a YouTube or Instagram video URL, downloads it with `yt-dlp`, and returns the file to the browser as a normal download.

This project was built to help our family save videos posted by our kids' church and school. It can also work with other supported public URLs.

## Requirements

- Node.js 18+
- `yt-dlp` installed and available as either:
  - `yt-dlp`
  - `python3 -m yt_dlp`

## Install `yt-dlp`

Examples:

```bash
brew install yt-dlp
```

or:

```bash
python3 -m pip install -U yt-dlp
```

## Run

```bash
npm start
```

Then open [http://127.0.0.1:3000](http://127.0.0.1:3000) on the host machine, or `http://<your-lan-ip>:3000` from another device on the same network.

## Notes

- The server listens on `0.0.0.0` by default so other devices on your LAN can connect.
- Downloaded files are stored in a temporary server-side folder and then streamed to the user's browser.
- Browser download location is controlled by each user's own browser settings.
