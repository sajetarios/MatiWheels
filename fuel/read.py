"""Read only DOE Mindanao weekly common RON 91 prices for Mati City."""
import datetime as dt
import html, re, subprocess, sys, urllib.parse, urllib.request
from decimal import Decimal
INDEX='https://doe.gov.ph/data-and-prices/liquid-fuels/retail-pump-prices/mindanao-pump-prices'
HOSTS={'doe.gov.ph','www.doe.gov.ph','prod-cms.doe.gov.ph','d24qbtp4vooyzi.cloudfront.net'}
TODAY=dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date()
def allowed(url):
    parts=urllib.parse.urlsplit(url)
    return parts.scheme=='https' and parts.netloc in HOSTS
class Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        if not allowed(newurl): raise ValueError('Unexpected DOE redirect')
        return super().redirect_request(req,fp,code,msg,headers,newurl)
def get(url):
    if not allowed(url): raise ValueError('Unexpected source')
    with urllib.request.build_opener(Redirect).open(url,timeout=20) as f:
        data=f.read(16000001)
        if len(data)>16000000: raise ValueError('Too large')
        return data
def links(source):
    source=html.unescape(source).replace(r'\u0026','&').replace(r'\/','/')
    found=[]
    for url in re.findall(r'https://[^"<>\s\\\x27]+',source):
        if not allowed(url) or url in found: continue
        name=urllib.parse.unquote(url).lower()
        if '.pdf' in name and ('monitor' in name or 'lfro' in name):
            found.append(url)
    return found
def read_page(page):
    page="\n".join(" ".join(line.split()) for line in page.splitlines())
    if not re.search(r'Mindanao\s+Field\s+Office',page,re.I) or not re.search(r'REGION\s+XI\b',page,re.I): return
    if not re.search(r'Davao\s+Oriental',page,re.I) or not re.search(r'\bCOMMON\b.{0,280}\bPRICE\b',page,re.I|re.S): return
    date=re.search(r'For the week\s*:\s*([A-Za-z]+)\s+(\d{1,2})\s*[-–]\s*(?:([A-Za-z]+)\s+)?(\d{1,2}),?\s+(20\d\d)',page,re.I)
    if not date:return
    month,day,last,end,year=date.groups()
    until=dt.datetime.strptime(f'{last or month} {end} {year}','%B %d %Y').date()
    start=until-dt.timedelta(days=6)
    if start.day!=int(day) or start.strftime('%B').lower()!=month.lower():return
    if not 0<=(TODAY-start).days<=35:return
    rows=[l for l in page.splitlines() if re.search(r'\bMati\s+City\b',l,re.I) and re.search(r'\bRON\s*91\b',l,re.I)]
    if len(rows)!=1:return
    m=re.search(r'(\d{1,3}\.\d{2})\s*-\s*(\d{1,3}\.\d{2})\s+(\d{1,3}\.\d{2})\s*$',rows[0])
    if not m:return
    low,high,common=[int(Decimal(s)*100) for s in m.groups()]
    if low<=common<=high and 5000<=common<=20000:return start,common
def run():
    urls=links(get(INDEX).decode())
    print('Reports found',len(urls))
    prices={}
    for url in urls[:9]:
        try:
            data=get(url)
            if not data.startswith(b'%PDF-'):continue
            pages=subprocess.run(['pdftotext','-layout','-','-'],input=data,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=15,check=True).stdout.decode().split('\f')
            for page in pages:
                if re.search(r'Mati\s+City',page,re.I):
                    print("Report:", " ".join(page.split())[:400])
                row=read_page(page)
                if row:prices.setdefault(row[0],set()).add(row[1])
        except Exception as e:print('Skipped report',type(e).__name__)
    if not prices:sys.exit('No recent unambiguous Mati City RON 91 common price')
    week=max(prices)
    if len(prices[week])!=1:sys.exit('Conflicting prices')
    value=prices[week].pop()
    print('Verified',week,value)
    print(f'week={week}\ncents={value}',file=open(sys.argv[1],'a'))
if __name__=='__main__':run()
