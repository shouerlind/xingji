"""按需联网检索公开攻略线索（零额外密钥，仅作为待核实补充资料）。"""
from __future__ import annotations

from html import unescape
from html.parser import HTMLParser
import re
import urllib.parse
import urllib.request


_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
                  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.5',
}


def _clean(text: str) -> str:
    return re.sub(r'\s+', ' ', unescape(text)).strip()


def _parse_so360(html: str) -> list[dict[str, str]]:
    results: list[dict[str, str]] = []
    for block in re.findall(r'<li[^>]*class="[^"]*res-list[^"]*"[^>]*>(.*?)</li>', html, re.S):
        heading = re.search(r'<h3[^>]*>(.*?)</h3>', block, re.S)
        if not heading:
            continue
        title = _clean(re.sub(r'<[^>]+>', '', heading.group(1)))
        if not title or '短视频大全' in title:
            continue
        mdurl = re.search(r'data-mdurl="([^"]+)"', block)
        href = re.search(r'href="([^"]+)"', heading.group(1))
        url = (mdurl.group(1) if mdurl else (href.group(1) if href else '')).strip()
        if not url.startswith(('http://', 'https://')):
            continue
        if '360kan.com' in url or 'so.com/link' in url:
            continue
        body = re.sub(r'<h3.*?</h3>', '', block, flags=re.S)
        body = re.sub(r'<(script|style|cite)[^>]*>.*?</\1>', '', body, flags=re.S)
        body = re.sub(r'<p[^>]*class="[^"]*res-linkinfo[^"]*"[^>]*>.*?</p>', '', body, flags=re.S)
        snippet = _clean(re.sub(r'<[^>]+>', ' ', body))
        snippet = re.sub(r'\s*反馈\s*$', '', snippet).strip()
        if not snippet or snippet.startswith('AI正在分析'):
            continue
        results.append({'title': title[:100], 'snippet': snippet[:240], 'url': url})
    return results


class _DdgLiteParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.results: list[dict[str, str]] = []
        self._in_link = False
        self._in_snip = False
        self._cur: dict[str, str] | None = None
        self._buf: list[str] = []

    def handle_starttag(self, tag, attrs):
        attr = dict(attrs)
        cls = attr.get('class', '')
        if tag == 'a' and 'result-link' in cls:
            self._in_link = True
            self._buf = []
            self._cur = {'title': '', 'snippet': '', 'url': attr.get('href', '')}
        elif tag == 'td' and 'result-snippet' in cls and self.results:
            self._in_snip = True
            self._buf = []

    def handle_endtag(self, tag):
        if tag == 'a' and self._in_link and self._cur is not None:
            self._in_link = False
            self._cur['title'] = _clean(''.join(self._buf))[:100]
            url = self._cur['url']
            if url.startswith('//'):
                url = 'https:' + url
            self._cur['url'] = url
            if self._cur['title'] and url.startswith(('http://', 'https://')):
                self.results.append(self._cur)
            self._cur = None
        elif tag == 'td' and self._in_snip and self.results:
            self._in_snip = False
            self.results[-1]['snippet'] = _clean(''.join(self._buf))[:240]

    def handle_data(self, data):
        if self._in_link or self._in_snip:
            self._buf.append(data)


def _fetch(url: str, timeout: float = 6.0) -> str:
    req = urllib.request.Request(url, headers=_HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read(512 * 1024)
        charset = resp.headers.get_content_charset() or 'utf-8'
        return raw.decode(charset, errors='replace')


def build_query(game_name: str, location: str, target: str, question: str) -> str:
    parts = []
    if game_name:
        parts.append(game_name)
    if location and location not in question:
        parts.append(location)
    if target and target not in question and len(target) <= 18:
        clean_target = re.sub(r'^[取搜推进核对]+|「|」', '', target).strip()
        if clean_target and clean_target not in ' '.join(parts):
            parts.append(clean_target)
    parts.append(question.strip())
    return _clean(' '.join(parts))[:90]


def search(query: str, *, limit: int = 5) -> list[dict[str, str]]:
    """依次尝试 360 搜索与 DuckDuckGo Lite，返回精简的公开攻略检索摘要。"""
    query = _clean(query)
    if not query:
        return []
    encoded = urllib.parse.quote(query)
    try:
        html = _fetch(f'https://www.so.com/s?q={encoded}', timeout=6.5)
        hits = _parse_so360(html)
        if hits:
            return hits[:limit]
    except OSError:
        pass
    try:
        html = _fetch(f'https://lite.duckduckgo.com/lite/?q={urllib.parse.quote_plus(query)}', timeout=5.5)
        parser = _DdgLiteParser()
        parser.feed(html)
        hits = [item for item in parser.results if item.get('snippet') or item.get('title')]
        if hits:
            return hits[:limit]
    except OSError:
        pass
    return []
