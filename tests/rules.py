from pathlib import Path
import sys,unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'pilot'))
from service import Pilot,now
class Cases(unittest.TestCase):
    def setUp(self):
        self.s=Pilot()
        self.route=dict(a=0,b=1,v=0,n=1,method='Cash')
    def call(self,k,op,**fields):
        return self.s.action(k,dict(role=self.s.users[k]['role'],op=op,**fields))
    def request(self,d='3'):
        self.ref=self.s.users[d]['ref']
        self.id=self.call('0','request',target=self.ref,**self.route)['trip']['id']
    def test_no_reassignment(self):
        self.s.users['1']['online']=False
        with self.assertRaises(ValueError):self.request('1')
        self.assertFalse(self.s.trips)
    def test_previous_only(self):
        self.assertIsNone(self.call('5','preview',target=self.s.users['3']['ref'],**self.route)['available'])
        self.assertEqual(self.call('0','previous')['drivers'][1]['status'],'Offline')
        self.s.users['3']['seen']-=91000
        self.assertTrue(all(d['status']=='Offline' for d in self.call('0','previous')['drivers']))
    def test_near(self):
        self.request('1')
        with self.assertRaises(ValueError):self.call('1','proposePickup',id=self.id,amount=30)
        self.assertEqual(self.call('1','accept',id=self.id)['trip']['fare'],100)
    def test_decline(self):
        self.request()
        self.call('3','proposePickup',id=self.id,amount=30)
        row=self.call('0','cancel',id=self.id)['history'][0]
        self.assertEqual((row['s'],row['fare'],row['extra']),(7,100,0))
        with self.assertRaises(ValueError):self.call('0','approvePickup',id=self.id,amount=30)
        self.assertEqual(self.s.users['3']['balance'],50000)
    def test_approval_bound_to_trip_passenger_and_amount(self):
        self.request()
        for amount in [-1,0,101,3.5,True]:
            with self.assertRaises(ValueError):self.call('3','proposePickup',id=self.id,amount=amount)
        self.call('3','proposePickup',id=self.id,amount=30)
        for k,op,amount in [('0','approvePickup',29),('5','approvePickup',30),('3','approvePickup',30),('3','accept',0),('3','proposePickup',32)]:
            with self.assertRaises(ValueError):self.call(k,op,id=self.id,amount=amount)
        self.assertEqual(self.s.trips[self.id]['fare'],100)
        t=self.call('0','approvePickup',id=self.id,amount=30)['trip']
        self.assertEqual((t['fare'],t['s']),(130,2))
        with self.assertRaises(ValueError):self.call('0','approvePickup',id=self.id,amount=30)
        for s in (2,3,4):self.call('3','advance',id=self.id,s=s)
        self.call('0','offerPayment',id=self.id)
        self.call('3','confirmPayment',id=self.id)
        with self.assertRaises(ValueError):self.call('3','confirmPayment',id=self.id)
        self.assertEqual(self.s.users['3']['balance'],48700)
        self.call('0','reviewRide',id=self.id,stars=5)
        with self.assertRaises(ValueError):self.call('0','reviewRide',id=self.id,stars=1)
    def test_expiry(self):
        self.request()
        self.call('3','proposePickup',id=self.id,amount=20)
        self.s.trips[self.id]['expires']=now()-1
        with self.assertRaises(ValueError):self.call('0','approvePickup',id=self.id,amount=20)
        self.assertFalse(self.s.trips)
    def test_placement(self):
        def first():return self.call('0','preview',**self.route)['available']
        self.assertEqual(first()['badge'],'Top rated')
        ad=self.call('2','promote',amount=25)['ad']
        self.assertEqual(first()['driver'],'Mika')
        op=dict(op='approve',id='2',placement=ad['id'])
        self.s.admin(op)
        self.assertEqual(first()['badge'],'Sponsored')
        with self.assertRaises(ValueError):self.s.admin(op)
        self.assertEqual(self.s.users['2']['balance'],47500)
        self.s.users['2']['ad']['ends']=0
        self.assertEqual(first()['driver'],'Mika')
        self.call('2','promote',amount=25);self.call('2','withdrawAd')
        new=self.call('2','promote',amount=25)['ad']
        with self.assertRaises(ValueError):self.s.admin(op)
        self.s.admin(dict(op='reject',id='2',placement=new['id']))
        self.assertEqual(self.s.users['2']['balance'],47500)
    def test_privacy_and_capacity(self):
        self.route['pin']=[6.9501,126.2171]
        self.request('1')
        t=self.call('1','get')['trip']
        self.assertNotIn('pin',t)
        self.assertNotIn('number',self.call('0','get')['trip']['pendingCar'])
        self.assertEqual(self.call('1','accept',id=self.id)['trip']['pin'],self.route['pin'])
        with self.assertRaises(ValueError):self.call('5','request',**dict(self.route,n=5))
if __name__=='__main__':unittest.main(verbosity=2)
