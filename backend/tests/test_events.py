from app.services.events import HISTORICAL_EVENTS, get_market_events


def test_events_are_strictly_sorted_and_well_populated():
    assert len(HISTORICAL_EVENTS) >= 45
    dates = [e.date for e in HISTORICAL_EVENTS]
    assert dates == sorted(dates)
    assert any(e.date == "2008-09-15" for e in HISTORICAL_EVENTS)
    assert any(e.date == "1997-11-21" and e.market == "KR" for e in HISTORICAL_EVENTS)


def test_events_filter_by_date_range_and_market():
    crisis_2008 = get_market_events(start="2008-01-01", end="2009-12-31", market="US")
    assert len(crisis_2008) >= 4
    assert all("2008-01-01" <= e.date <= "2009-12-31" for e in crisis_2008)
    assert all(e.market in {"US", "GLOBAL"} for e in crisis_2008)
    # KR-only event (2008-10-24 KOSPI panic) must be excluded for US market filter
    assert not any(e.market == "KR" for e in crisis_2008)

    kr_events = get_market_events(start="1997-01-01", end="2001-12-31", market="KR")
    assert any(e.date == "1997-11-21" for e in kr_events)
    assert all(e.market in {"KR", "GLOBAL"} for e in kr_events)
