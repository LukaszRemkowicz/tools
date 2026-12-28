# photoshop

## social_2048.jsx

Saves the picture open in Photoshop as a JPG for social media, without circles (banding) in a smooth sky.

- Works on a duplicate: the open document is neither changed nor saved.
- Converts to sRGB, longer side 2048 px (a smaller picture is not enlarged), JPG quality 12.
- Adds a soft grey grain and a soft grain in the colour alone, so the steps survive the service's recompression.
- The JPG goes beside the open file as `<name>_social_2048.jpg`. It overwrites nothing and carries none of the picture's metadata.

### Run

File > Scripts > Browse…, then pick `social_2048.jsx`. Takes about 9 seconds.

### Keep it in the menu

```bash
sudo install -m 644 social_2048.jsx "/Applications/Adobe Photoshop 2027/Presets/Scripts/"
```

Restart Photoshop; the script is then under File > Scripts.

### Settings

At the top of the file: `side`, `grey` and `colour` (grain strength, 0-100), `suffix`. Raise the grain if circles still show.

Tried in Photoshop 2027 on macOS. The strengths were set on a simulated recompression (1080 px, JPEG quality 72), not on a real post.
