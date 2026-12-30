#!/usr/bin/env python3
"""
Batch-import EnglishPod365 chapters from local archive into XHX Learn:
  - Extracts title, dialogue turns & Key Vocabulary from each chapter's PDF (macOS PDFKit)
  - Runs local faster-whisper (base.en, word_timestamps=True) to align exact per-turn timestamps
  - Uploads dialogue audio (*dg.mp3 or *pr.mp3) and PDF to Cloudflare R2 (ailearn-audio/englishpod/)
  - Merges idempotently into Web/ailearn/listening/englishpod/data.json

Usage:
  uv run --with faster-whisper python Web/ailearn/scripts/import_englishpod.py 15 30
"""
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

import av
import numpy as np
from faster_whisper import WhisperModel

SRC_ROOT = Path("/Users/xiaohaixiong/Learn/English/Listening/englishpod365-main")
REPO_ROOT = Path("/Users/xiaohaixiong/Learn/Coding/Web/ailearn")
DATA_JSON = REPO_ROOT / "listening/englishpod/data.json"
WORKER_DIR = REPO_ROOT / "worker"
R2_BASE = "https://pub-b3c4d99303d24c248ecae143fce58c61.r2.dev"


def extract_pdf_text(pdf_path: Path) -> str:
    swift_code = (
        'import Foundation; import PDFKit; '
        'let u = URL(fileURLWithPath: CommandLine.arguments[1]); '
        'if let d = PDFDocument(url: u) { '
        'for i in 0..<d.pageCount { print(d.page(at: i)?.string ?? "") } }'
    )
    out = subprocess.check_output(["swift", "-e", swift_code, str(pdf_path)], text=True)
    return out


def clean_text_line(s: str) -> str:
    s = s.replace("\u2019", "'").replace("\u2018", "'").replace("\u201c", '"').replace("\u201d", '"')
    s = s.replace("\u2014", " - ").replace("\u2013", "-")
    return re.sub(r"\s+", " ", s).strip()


def parse_ep_pdf(pdf_path: Path, chap_id: str):
    raw = extract_pdf_text(pdf_path)
    lines = []
    for ln in raw.splitlines():
        t = ln.strip()
        if not t:
            continue
        if "Visit the Online Review" in t or "Praxis Language" in t:
            continue
        if re.fullmatch(r"\d+", t):
            continue
        lines.append(t)

    # 1. Title is first line, stripping trailing "(C0015)"
    title = chap_id
    start_idx = 0
    if lines:
        m_title = re.match(r"^(.*?)\s*\([A-Z]\d{4}\)\s*$", lines[0])
        if m_title:
            title = clean_text_line(m_title.group(1))
            start_idx = 1
        else:
            title = clean_text_line(lines[0])
            start_idx = 1

    # 2. Split dialogue vs Key Vocabulary vs Supplementary Vocabulary
    vocab_idx = len(lines)
    for i in range(start_idx, len(lines)):
        if re.match(r"^Key\s+Vocabulary$", lines[i], re.I):
            vocab_idx = i
            break

    dialogue_lines = lines[start_idx:vocab_idx]
    turns = []
    speaker_re = re.compile(r"^([A-Za-z][A-Za-z0-9 .]{0,14}):\s*(.*)$")
    for ln in dialogue_lines:
        m = speaker_re.match(ln)
        if m:
            spk = m.group(1).strip()
            txt = m.group(2).strip()
            # Skip non-spoken sound cues / songs if labeled SONG
            if spk.upper() in ("SONG", "MUSIC", "SFX"):
                continue
            turns.append({"speaker": spk, "text": txt})
        elif turns:
            prev = turns[-1]["text"]
            if prev.endswith("-") and not prev.endswith(" -"):
                turns[-1]["text"] = prev[:-1] + ln
            else:
                turns[-1]["text"] = prev + " " + ln

    cleaned_turns = []
    for t in turns:
        txt = clean_text_line(t["text"])
        if len(txt) >= 2:
            cleaned_turns.append({"speaker": t["speaker"], "text": txt, "start": None, "end": None})

    # 3. Parse Key Vocabulary (stop at Supplementary Vocabulary)
    vocab = []
    if vocab_idx < len(lines):
        supp_idx = len(lines)
        for i in range(vocab_idx + 1, len(lines)):
            if re.match(r"^Supplementary\s+Vocabulary$", lines[i], re.I):
                supp_idx = i
                break
        v_block = "\n".join(lines[vocab_idx + 1 : supp_idx])
        # Collapse hyphen line breaks in PDF column wrap
        v_block = re.sub(r"-\n([a-z])", r"\1", v_block)
        # Match patterns like: <word> (phrase|Adjective|common noun...|principle verb...|verb|noun|adverb|Interjection|Expression) <meaning>
        pos_pat = (
            r"(phrase|Adjective|Adverb|Interjection|Expression|Preposition|Conjunction|"
            r"common\s+noun(?:,\s*(?:singular|plural|non-variable))?|"
            r"principle\s+verb(?:,\s*[a-z ]+)?|"
            r"verb(?:,\s*[a-z ]+)?|noun(?:,\s*[a-z ]+)?)"
        )
        v_flat = re.sub(r"\s+", " ", v_block)
        matches = list(re.finditer(pos_pat, v_flat, re.I))
        for idx, m in enumerate(matches):
            if idx == 0:
                w_raw = v_flat[: m.start()].strip()
            else:
                # Word is trailing tokens after previous meaning — tricky in multi-col PDF, keep conservative
                prev_end = matches[idx - 1].end()
                between = v_flat[prev_end : m.start()].strip()
                # Heuristic: take last 1-3 words if short, else skip noisy split
                w_raw = ""
                if between:
                    # Often meaning ends with punctuation or lowercase clause, word starts cleanly
                    toks = between.split()
                    if len(toks) <= 3:
                        w_raw = between
            pos_raw = m.group(1).strip().lower()
            pos_short = "phrase" if "phrase" in pos_raw or "expr" in pos_raw else (
                "verb" if "verb" in pos_raw else (
                    "noun" if "noun" in pos_raw else (
                        "adj" if "adj" in pos_raw else ("adv" if "adv" in pos_raw else pos_raw[:12])
                    )
                )
            )
            next_start = matches[idx + 1].start() if idx + 1 < len(matches) else len(v_flat)
            mean_raw = v_flat[m.end() : next_start].strip()
            if idx == 0 and w_raw and mean_raw:
                vocab.append({"word": clean_text_line(w_raw)[:48], "pos": pos_short, "meaning": clean_text_line(mean_raw)[:120]})

    # Better clean line-by-line Key Vocabulary parser tailored to EnglishPod PDFs
    if vocab_idx < len(lines):
        supp_idx = len(lines)
        for i in range(vocab_idx + 1, len(lines)):
            if re.match(r"^Supplementary\s+Vocabulary$", lines[i], re.I):
                supp_idx = i
                break
        v_lines = lines[vocab_idx + 1 : supp_idx]
        parsed_v = []
        pos_inline = re.compile(
            r"^(?P<w>[A-Za-z][A-Za-z' -]{0,36}?)\s*(?P<pos>phrase|Adjective|Adverb|Interjection|Expression|common\s+noun|principle\s+verb|proper\s+noun)\b(?P<rest>.*)$",
            re.I,
        )
        for ln in v_lines:
            m = pos_inline.match(ln)
            if m:
                w = clean_text_line(m.group("w"))
                p_raw = m.group("pos").lower()
                pos_s = "phrase" if "phrase" in p_raw or "expr" in p_raw else (
                    "verb" if "verb" in p_raw else (
                        "noun" if "noun" in p_raw else ("adj" if "adj" in p_raw else "adv")
                    )
                )
                rest = clean_text_line(re.sub(r"^[,;\s]*(?:singular|plural|non-variable|present\s+simple|past\s+simple|infinitive|continuous)[,;\s]*", "", m.group("rest"), flags=re.I))
                if w and len(w) <= 36:
                    parsed_v.append({"word": w, "pos": pos_s, "meaning": rest})
            elif parsed_v:
                clean_ln = clean_text_line(re.sub(r"^(?:verb,|noun,|singular|plural|present|past|simple|infinitive|non-variable|sin-|gular|infin-|itive)\b\.?\s*", "", ln, flags=re.I))
                if clean_ln and len(parsed_v[-1]["meaning"]) < 110:
                    prev_m = parsed_v[-1]["meaning"]
                    if prev_m.endswith("-"):
                        parsed_v[-1]["meaning"] = prev_m[:-1] + clean_ln
                    else:
                        parsed_v[-1]["meaning"] = (prev_m + " " + clean_ln).strip()
        if parsed_v:
            vocab = [v for v in parsed_v if v["word"] and v["meaning"]][:12]

    transcript = "\n\n".join(f"{t['speaker']}: {t['text']}" for t in cleaned_turns)
    return title, cleaned_turns, transcript, vocab


def load_16k(path: Path, max_sec=None):
    c = av.open(str(path))
    res = av.audio.resampler.AudioResampler(format="fltp", layout="mono", rate=16000)
    chunks = []
    total = 0
    for f in c.decode(audio=0):
        for rf in res.resample(f):
            arr = rf.to_ndarray()[0]
            chunks.append(arr)
            total += len(arr)
            if max_sec and total >= max_sec * 16000:
                break
        if max_sec and total >= max_sec * 16000:
            break
    c.close()
    return np.concatenate(chunks) if chunks else np.zeros(0, dtype=np.float32)


def norm_words(text: str):
    return re.findall(r"[a-z0-9']+", text.lower().replace("\u2019", "'"))


def align_turns_to_words(turns, w_list, audio_dur: float, is_full_podcast: bool):
    """Monotonic fuzzy alignment of PDF turns against Whisper word timestamps."""
    if not turns or not w_list:
        return turns, [0.0, round(audio_dur, 1)]

    w_tokens = [re.sub(r"[^a-z0-9']", "", w["w"].lower()) for w in w_list]
    n_w = len(w_tokens)

    # For full podcast (*pr.mp3), first locate the dialogue start region by matching the first 2 turns combined
    search_start = 0
    if is_full_podcast:
        probe = []
        for t in turns[:3]:
            probe.extend(norm_words(t["text"]))
        probe = probe[:18]
        best_pos, best_score = 0, -1.0
        win = max(len(probe) + 8, 20)
        for i in range(0, max(1, n_w - len(probe))):
            # Dialogue in EnglishPod pr.mp3 usually starts between 35s and 240s
            if w_list[i]["s"] < 25.0 or w_list[i]["s"] > 260.0:
                continue
            cand = w_tokens[i : i + win]
            cand_set = set(cand)
            hits = sum(1 for tok in probe if tok in cand_set)
            # Bonus for exact first-word match
            if probe and w_tokens[i] == probe[0]:
                hits += 1.5
            if hits > best_score:
                best_score = hits
                best_pos = i
        search_start = max(0, best_pos - 4)

    cursor = search_start
    aligned = []
    for t_idx, t in enumerate(turns):
        t_words = norm_words(t["text"])
        if not t_words:
            aligned.append(t)
            continue
        m = len(t_words)
        # Search forward from cursor within a reasonable lookahead window
        max_look = min(n_w, cursor + max(35, m * 4))
        best_i = None
        best_sc = 0.0
        for i in range(cursor, max_look):
            seg_end_i = min(n_w, i + max(m + 4, int(m * 1.35)))
            window = w_tokens[i:seg_end_i]
            if not window:
                continue
            # Ordered subsequence score
            wi = 0
            matched = 0
            last_match_offset = 0
            for tw in t_words:
                found = False
                for k in range(wi, min(len(window), wi + 6)):
                    if window[k] == tw or (len(tw) >= 4 and len(window[k]) >= 4 and window[k][:4] == tw[:4]):
                        matched += 1
                        wi = k + 1
                        last_match_offset = k
                        found = True
                        break
            ratio = matched / m
            # Prefer closer match to cursor to avoid jumping to 2nd replay of dialogue in dg.mp3/pr.mp3
            dist_pen = (i - cursor) * 0.008
            sc = ratio - dist_pen
            if matched >= max(1, int(m * 0.45)) and sc > best_sc:
                best_sc = sc
                best_i = (i, i + max(last_match_offset, min(len(window) - 1, m - 1)))
        if best_i is not None:
            s_idx, e_idx = best_i
            s_sec = max(0.0, round(w_list[s_idx]["s"] - 0.25, 1))
            e_sec = min(round(audio_dur, 1), round(w_list[min(e_idx, n_w - 1)]["e"] + 0.35, 1))
            if e_sec <= s_sec + 0.4:
                e_sec = min(round(audio_dur, 1), round(s_sec + max(1.2, m * 0.32), 1))
            aligned.append({**t, "start": s_sec, "end": e_sec})
            cursor = min(n_w - 1, e_idx + 1)
        else:
            aligned.append(t)

    # Fill any unmatched turns by clean linear interpolation between neighbors
    for i, t in enumerate(aligned):
        if t["start"] is not None:
            continue
        prev_end = None
        for j in range(i - 1, -1, -1):
            if aligned[j]["end"] is not None:
                prev_end = aligned[j]["end"]
                break
        next_start = None
        for j in range(i + 1, len(aligned)):
            if aligned[j]["start"] is not None:
                next_start = aligned[j]["start"]
                break
        if prev_end is not None and next_start is not None and next_start > prev_end:
            t["start"] = round(prev_end, 1)
            t["end"] = round(next_start, 1)
        elif prev_end is not None:
            t["start"] = round(prev_end, 1)
            t["end"] = min(round(audio_dur, 1), round(prev_end + max(1.8, len(norm_words(t["text"])) * 0.35), 1))
        elif next_start is not None:
            est = max(1.8, len(norm_words(t["text"])) * 0.35)
            t["start"] = max(0.0, round(next_start - est, 1))
            t["end"] = round(next_start, 1)

    starts = [t["start"] for t in aligned if t["start"] is not None]
    ends = [t["end"] for t in aligned if t["end"] is not None]
    if starts and ends:
        d_range = [round(min(starts), 1), round(max(ends), 1)]
    else:
        d_range = [0.0, round(min(audio_dur, 120.0), 1)]
    return aligned, d_range


def find_chapter_dir(num: int):
    num_str = f"{num:04d}"
    for group in sorted(SRC_ROOT.iterdir()):
        if not group.is_dir():
            continue
        cand = group / num_str
        if cand.is_dir():
            return cand
    return None


def upload_to_r2(local_path: Path, r2_key: str, content_type: str):
    cmd = [
        "npx", "wrangler", "r2", "object", "put",
        f"ailearn-audio/{r2_key}",
        "--file", str(local_path),
        "--content-type", content_type,
        "--remote",
    ]
    subprocess.run(cmd, cwd=str(WORKER_DIR), check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)


def main():
    start_num = int(sys.argv[1]) if len(sys.argv) > 1 else 15
    end_num = int(sys.argv[2]) if len(sys.argv) > 2 else 30
    skip_upload = "--no-upload" in sys.argv

    data = json.loads(DATA_JSON.read_text(encoding="utf-8"))
    by_id = {c["id"]: c for c in data.get("chapters", [])}

    print(f"Loading faster-whisper base.en model...")
    model = WhisperModel("base.en", device="cpu", compute_type="int8")

    imported = 0
    for num in range(start_num, end_num + 1):
        cdir = find_chapter_dir(num)
        if not cdir:
            print(f"  [SKIP] {num:04d}: directory not found")
            continue
        pdfs = sorted([p for p in cdir.glob("englishpod_*.pdf") if "(2)" not in p.name])
        if not pdfs:
            print(f"  [SKIP] {num:04d}: no pdf")
            continue
        pdf_path = pdfs[0]
        m_id = re.search(r"englishpod_([A-Z]\d{4})", pdf_path.name)
        if not m_id:
            print(f"  [SKIP] {num:04d}: bad pdf name {pdf_path.name}")
            continue
        chap_id = m_id.group(1)

        dg = list(cdir.glob(f"englishpod_{chap_id}dg.mp3"))
        pr = list(cdir.glob(f"englishpod_{chap_id}pr.mp3"))
        is_full_podcast = False
        if dg:
            mp3_path = dg[0]
        elif pr:
            mp3_path = pr[0]
            is_full_podcast = True
        else:
            print(f"  [SKIP] {chap_id}: no dg/pr mp3")
            continue

        t0 = time.time()
        title, turns, transcript, vocab = parse_ep_pdf(pdf_path, chap_id)
        max_sec = 320 if is_full_podcast else None
        audio_np = load_16k(mp3_path, max_sec=max_sec)
        audio_dur = len(audio_np) / 16000.0
        segs, _ = model.transcribe(audio_np, word_timestamps=True, vad_filter=False)
        w_list = []
        for seg in segs:
            for w in (seg.words or []):
                w_list.append({"w": w.word.strip(), "s": float(w.start), "e": float(w.end)})
        aligned_turns, d_range = align_turns_to_words(turns, w_list, audio_dur, is_full_podcast)

        mp3_key = f"englishpod/{chap_id}-dialogue.mp3"
        pdf_key = f"englishpod/{chap_id}.pdf"
        if not skip_upload:
            upload_to_r2(mp3_path, mp3_key, "audio/mpeg")
            upload_to_r2(pdf_path, pdf_key, "application/pdf")

        by_id[chap_id] = {
            "id": chap_id,
            "date": f"EP-{num:04d}",
            "title": title,
            "dialogue_audio": f"{R2_BASE}/{mp3_key}",
            "dialogue_range": d_range,
            "pdf": f"{R2_BASE}/{pdf_key}",
            "transcript": transcript,
            "turns": aligned_turns,
            "vocabulary": vocab,
        }
        imported += 1
        print(
            f"  ✅ {chap_id} ({title}) · {len(aligned_turns)} turns · range={d_range} · "
            f"{len(vocab)} vocab · {'pr.mp3' if is_full_podcast else 'dg.mp3'} · {time.time()-t0:.1f}s"
        )

    # Sort chapters numerically by trailing 4-digit episode number
    def ep_num(ch):
        m = re.search(r"(\d{4})$", ch.get("id", ""))
        return int(m.group(1)) if m else 9999

    sorted_chapters = sorted(by_id.values(), key=ep_num)
    DATA_JSON.write_text(json.dumps({"chapters": sorted_chapters}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"\n🎉 Imported {imported} chapters! Total in data.json: {len(sorted_chapters)}")


if __name__ == "__main__":
    main()
