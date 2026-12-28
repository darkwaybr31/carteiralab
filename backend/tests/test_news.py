from app.models import Asset
from app.services.news import (
    _classify_category,
    _classify_sentiment,
    _match_portfolio_tickers,
    _parse_rss_xml,
    _url_hash,
    sanitize_http_url,
)


def test_sanitize_http_url_blocks_xss_schemes():
    assert sanitize_http_url("https://www.infomoney.com.br/mercados/") == "https://www.infomoney.com.br/mercados/"
    assert sanitize_http_url("http://example.com/news") == "http://example.com/news"
    assert sanitize_http_url("javascript:alert(1)") is None
    assert sanitize_http_url("data:text/html,<script>alert(1)</script>") is None
    assert sanitize_http_url("vbscript:msgbox(1)") is None
    assert sanitize_http_url("") is None


def test_rss_rejects_xss_urls_and_dtd_and_parses_atom():
    xss_rss = """<?xml version="1.0"?><rss><channel><item>
        <title>Malicious</title><link>javascript:alert(1)</link><description>Bad</description>
    </item><item>
        <title>Safe</title><link>https://example.com/ok</link><description>Good</description>
    </item></channel></rss>"""
    parsed = _parse_rss_xml(xss_rss, "Test", "macro")
    assert len(parsed) == 1
    assert parsed[0]["title"] == "Safe"

    dtd_xml = """<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY x "a">]><rss><channel><item>
        <title>DTD</title><link>https://example.com</link>
    </item></channel></rss>"""
    assert _parse_rss_xml(dtd_xml, "DTD", "macro") == []

    atom_xml = """<?xml version="1.0" encoding="utf-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <title>Atom Headline</title>
        <link href="https://example.com/atom-1"/>
        <summary>Resumo Atom</summary>
        <updated>2026-12-20T12:00:00Z</updated>
      </entry>
    </feed>"""
    atom_items = _parse_rss_xml(atom_xml, "AtomSrc", "macro")
    assert len(atom_items) == 1
    assert atom_items[0]["title"] == "Atom Headline"
    assert atom_items[0]["url"] == "https://example.com/atom-1"


def test_company_name_is_not_a_common_word():
    vale = [Asset(id=1, ticker="VALE3", name="Vale S.A.", asset_class="acoes_br", currency="BRL")]
    assert _match_portfolio_tickers("O governo diz que o acordo vale para todos", vale) == []
    assert _match_portfolio_tickers("Lucro da Vale cresce", vale) == _match_portfolio_tickers("VALE sobe", vale) == ["VALE3"]


def test_short_ticker_matching_avoids_portuguese_false_positives():
    assets = [
        Asset(id=1, ticker="O", name="Realty Income", asset_class="internacional", currency="USD"),
        Asset(id=2, ticker="SOL", name="Solana", asset_class="cripto", currency="USD"),
        Asset(id=3, ticker="RIO", name="Rio Tinto", asset_class="internacional", currency="USD"),
        Asset(id=4, ticker="BA", name="Boeing", asset_class="internacional", currency="USD"),
        Asset(id=5, ticker="VOO", name="Vanguard S&P 500 ETF", asset_class="internacional", currency="USD"),
        Asset(id=6, ticker="WEGE3", name="WEG S.A.", asset_class="acoes_br", currency="BRL"),
    ]

    prose = "O Banco Central no Rio de Janeiro comentou sob forte sol sobre um voo de helicóptero."
    assert _match_portfolio_tickers(prose, assets) == []

    real_hits = "Ações da WEGE3 e do ETF VOO sobem; $O e Rio Tinto anunciam dividendos e Boeing entrega jatos."
    matched = _match_portfolio_tickers(real_hits, assets)
    assert set(matched) == {"WEGE3", "VOO", "O", "RIO", "BA"}


def test_word_boundary_sentiment_category_and_utm_dedup():
    # "falta" must NOT match "alta"; "caixa" must NOT match "cai"
    assert _classify_sentiment("Falta recursos na caixa econômica") == "neutral"
    assert _classify_sentiment("Lucro sobe e empresa aprova dividendos") == "positive"

    # "inflação" / "operação" must NOT falsely score "ação" in acoes_br
    assert _classify_category("A inflação e a variação da operação de juros no Copom", "macro") == "macro"

    # Tracking params stripped before URL hashing
    h1 = _url_hash("https://example.com/noticia?utm_source=rss&utm_medium=feed", "Title")
    h2 = _url_hash("https://example.com/noticia/", "Title")
    assert h1 == h2
