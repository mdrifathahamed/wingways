# Make the film yourself

[`bird_globe.py`](bird_globe.py) is the script that made the [Wingways film](https://mdrifathahamed.github.io/wingways/media/wingways.mp4). Give it a song, and it finds the beat, counts down from 10 and sends the birds off when the music takes off. The lines run faster where the song is louder and busier, so every song gives a different film.

**You need your own song.** Mine is under copyright and is not included. An MP3 or WAV file works, best with a clear beat and at least a minute long.

## 1. Install (once)

**Windows** (PowerShell, or the terminal in VS Code)

1. Install Python from [python.org](https://www.python.org/downloads/). If the installer shows *Add python.exe to PATH*, tick it.
2. Install ffmpeg and the packages:

```
winget install ffmpeg
python -m pip install numpy pandas opencv-python pillow
```

3. Close VS Code or the terminal completely and open it again, otherwise ffmpeg is not found.

**Mac** (Terminal, with [Homebrew](https://brew.sh))

```
brew install python ffmpeg
python3 -m venv ~/birds
source ~/birds/bin/activate
pip install numpy pandas opencv-python pillow
```

In every new Terminal window, run the `source` line again before you start.

## 2. Run

Download [`bird_globe.py`](https://raw.githubusercontent.com/mdrifathahamed/wingways/main/video/bird_globe.py) (right-click, *Save link as*) into a new folder, put your song beside it as `song.mp3`, and open a terminal in that folder.

| What you want | Command |
|---|---|
| Watch it full screen | `python bird_globe.py song.mp3` |
| Watch it with the music | `python bird_globe.py song.mp3 --sound` |
| Save a vertical video, 1080 × 1920 | `python bird_globe.py song.mp3 --save` |
| Save a wide video, 1920 × 1080 | `python bird_globe.py song.mp3 --save --wide` |
| Save a wide video in 4K | `python bird_globe.py song.mp3 --save --wide --4k` |
| One picture, at second 20 | `python bird_globe.py song.mp3 --still 20` |

The first run downloads about 200 MB of open data and then draws about 1,400 frames, which can take a long time on a slow computer. When it says *Ready*, press Enter; Esc stops the film. If you stop it while it is drawing, run the same command again and it carries on.

Saving gives you a silent video, a copy with your song, and `bird_globe_credits.txt`.

## 3. Make it yours

Open the script and change only the part called `SETTINGS`.

- **The name in the corner:** put your own name in the `COPYRIGHT` line, or write `COPYRIGHT = ""` for no name. `\n` starts a new line.
- **The timing:** if the countdown ends at the wrong moment, replace `"auto"` in `DROP` with the second at which the fast part of your song begins.
- **The look:** colours, dot size, the size of the globe and the number of turns are all there too.

If you share your film, please paste in the text of `bird_globe_credits.txt`: the tracks belong to the researchers who tagged the birds, and the CC BY 4.0 data sets require it.

## If something goes wrong

| Message | What to do |
|---|---|
| `python` is not recognised (Windows) | Try `py` instead of `python`. If that fails too, use the full path, for example `& "$env:LOCALAPPDATA\Python\pythoncore-3.14-64\python.exe" bird_globe.py song.mp3` |
| `ffmpeg was not found` | Close VS Code or the terminal completely and open it again |
| `No module named ...` | Install the packages with the same Python that you run: `python -m pip install numpy pandas opencv-python pillow` |
| The site asks for a pause | Wait; the script tries again by itself, and finished files are kept |
| The film is not smooth | Add `--browser` to play it in the browser |

## Known limits

This is the script exactly as it made the film. It still shows some false positions of Montagu's harriers and Atlantic puffins, and it counts five white-naped cranes as demoiselle cranes, so it says 19 species. The [globe](https://mdrifathahamed.github.io/wingways/) uses the cleaned data. All birds share one calendar, although they were tracked in different years.

## Licence

The script is free to use and change under the [MIT licence](../LICENSE). The bird data and your song keep their own terms.
