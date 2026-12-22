import re,json,sys,urllib.request,urllib.error,base64
B='http://localhost:39007'
H={'Content-Type':'application/json','Authorization':'Basic '+base64.b64encode(b'a:b').decode(),'x-hydrabyte-orgid':'ORG1','x-hydrabyte-role':'org.owner'}
rows=[];par=None
for l in open(sys.argv[1],encoding='utf8'):
    l=l.strip()
    m=re.match(r'^\d+\.\s*(\w+)\s*[–-]\s*(.+)$',l)
    if m: par=m.group(1); rows.append((par,'',m.group(2))); continue
    m=re.match(r'^(\w+):\s*(.+)$',l)
    if m: rows.append((m.group(1),par,m.group(2)))
rows=[r for r in rows if not r[1]]+[r for r in rows if r[1]]
ok=0;fail=0;ids=[]
for i,(code,parent,name) in enumerate(rows):
    body={"code":code,"parentCode":parent,"index":i,"name":name,"note":name,"isActive":True,"isSelectable":bool(parent)}
    try:
        r=urllib.request.urlopen(urllib.request.Request(B+'/results',data=json.dumps(body).encode(),headers=H,method='POST'),timeout=20)
        d=json.load(r); ok+=1; ids.append(d.get('id'))
    except urllib.error.HTTPError as e:
        fail+=1; print('FAIL',code,parent,e.code,e.read()[:100])
print('loaded',ok,'failed',fail)
