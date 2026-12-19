from read import read_page,links,allowed
import datetime as dt
import read
read.TODAY=dt.date(2026,12,19)
page="""Mindanao Field Office
REGION XI
(For the week: December 8-14, 2026)
Davao Oriental     COMMON PRICE
Mati City     RON 91    -     61.00 - 69.00    61.00 - 69.00   66.50"""
assert read_page(page)==(dt.date(2026,12,8),6650)
for a,b in [('Mati City','Lupon'),('RON 91','RON 95'),('66.50','NONE'),('66.50','70.00'),('2026','2025'),('8-14','8-13'),('REGION XI','REGION XII'),('Davao Oriental','Davao del Sur')]:
    assert not read_page(page.replace(a,b))
assert not read_page(page+page)
assert not allowed('https://doe.gov.ph.example.com/monitor.pdf')
assert links('<a href="https://doe.gov.ph/LFRO.pdf">one</a>')==['https://doe.gov.ph/LFRO.pdf']
print('Mati validation fixtures passed')
