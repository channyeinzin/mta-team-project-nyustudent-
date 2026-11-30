"""On-demand Spanish translation of public transit notices; never replaces the source."""
from collections import OrderedDict
from datetime import date
from html import unescape
import re
import time
from threading import Lock

import requests
from flask import Blueprint, jsonify, request

api = Blueprint('alert_translation', __name__, url_prefix='/api/alerts')
URL = 'https://api.mymemory.translated.net/get'
MAX_BYTES = 2400
DAILY_LIMIT = 4500  # leave headroom under the anonymous provider's 5000 chars/day
CACHE_SIZE = 512
lock = Lock()
cache = OrderedDict()
usage_day = None
usage = 0
retry_after = 0


def chunks(text, max_bytes=480):
    # Split at word boundaries and never truncate a notice.
    words = text.split()
    result, part = [], ''
    for word in words:
        if len(word.encode('utf-8')) > max_bytes:
            raise ValueError('Oversized word')
        candidate = f'{part} {word}' if part else word
        if len(candidate.encode('utf-8')) > max_bytes:
            result.append(part)
            part = word
        else:
            part = candidate
    if part:
        result.append(part)
    return result


def normalize_tokens(text):
    return re.sub(r'\[\s*([A-Za-z0-9]+)\s*\]', r'[\1]', text)


def tokens(text):
    return re.findall(r'\[([A-Za-z0-9]+)\]', normalize_tokens(text))


def translate(text):
    global usage_day, usage, retry_after
    text = normalize_tokens(text)
    with lock:
        if text in cache:
            cache.move_to_end(text)
            return cache[text]
        today = date.today()
        if usage_day != today:
            usage_day, usage = today, 0
        if time.monotonic() < retry_after or usage + len(text) > DAILY_LIMIT:
            return None
        try:
            parts = chunks(text)
            out = []
            for part in parts:
                usage += len(part)
                r = requests.get(URL, params={'q': part, 'langpair': 'en|es'}, timeout=(3, 5))
                r.raise_for_status()
                data = r.json()
                if str(data.get('responseStatus')) != '200' or data.get('quotaFinished') is True:
                    raise ValueError('Translation provider unavailable')
                value = normalize_tokens(unescape(data['responseData']['translatedText'])).strip()
                if not value or tokens(value) != tokens(part) or value.upper().startswith('MYMEMORY WARNING'):
                    raise ValueError('Invalid translation or altered route identifiers')
                out.append(value)
            result = ' '.join(out)
            cache[text] = result
            if len(cache) > CACHE_SIZE:
                cache.popitem(last=False)
            return result
        except (requests.RequestException, ValueError, KeyError, TypeError, AttributeError):
            retry_after = time.monotonic() + 60
            return None


@api.get('/translate')
def translate_notice():
    text = request.args.get('q', '').strip()
    if not text or len(text.encode('utf-8')) > MAX_BYTES:
        return jsonify(available=False, reason='invalid_text'), 400
    result = translate(text)
    return jsonify(available=bool(result), text=result, source='machine' if result else None)
