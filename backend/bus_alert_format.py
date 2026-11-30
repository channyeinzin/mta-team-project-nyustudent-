"""Convert MTA alert HTML into plain text and optional trusted MTA links."""
from html.parser import HTMLParser
from urllib.parse import urlsplit
import re


class NoticeParser(HTMLParser):
    BLOCKS = {'p', 'div', 'br', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'tr', 'section', 'blockquote', 'hr'}
    HIDDEN = {'script', 'style', 'template'}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.links = []
        self.hidden = []

    def handle_starttag(self, tag, attrs):
        if tag in self.HIDDEN:
            self.hidden.append(tag)
        if self.hidden:
            return
        if tag in self.BLOCKS:
            self.parts.append('\n')
        if tag == 'a':
            url = dict(attrs).get('href') or ''
            try:
                parsed = urlsplit(url)
                host = parsed.hostname or ''
                if (parsed.scheme == 'https' and not parsed.username and not parsed.password
                        and (host == 'mta.info' or host.endswith('.mta.info'))
                        and url not in self.links):
                    self.links.append(url)
            except ValueError:
                pass

    def handle_endtag(self, tag):
        if self.hidden:
            if tag == self.hidden[-1]:
                self.hidden.pop()
            return
        if tag in self.BLOCKS:
            self.parts.append('\n')

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        self.handle_endtag(tag)

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def parse_notice(value):
    parser = NoticeParser()
    parser.feed(value or '')
    parser.close()
    text = '\n'.join(line for line in (re.sub(r'\s+', ' ', x).strip() for x in ''.join(parser.parts).split('\n')) if line)
    return text, parser.links


def remove_heading(heading, body):
    """Remove only an exact leading heading, allowing whitespace variations."""
    if not heading or not body:
        return body
    pattern = r'^' + r'\s+'.join(re.escape(word) for word in heading.split()) + r'(?=\s|$)'
    return re.sub(pattern, '', body, count=1, flags=re.IGNORECASE).lstrip()


def format_alert(alert):
    result = dict(alert)
    links = []
    for title, description in [('title', 'description'), ('title_es', 'description_es')]:
        head, head_links = parse_notice(alert.get(title))
        body, body_links = parse_notice(alert.get(description))
        result[title] = head or (None if title.endswith('_es') else '')
        result[description] = remove_heading(head, body) if body else (None if description.endswith('_es') else '')
        for url in head_links + body_links:
            if url not in links:
                links.append(url)
    result['links'] = links
    return result
