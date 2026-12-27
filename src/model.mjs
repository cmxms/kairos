export const YEAR=365*86400, rate=Number(process.env.KAIROS_RATE??.04)
const pdf=x=>Math.exp(-x*x/2)/Math.sqrt(2*Math.PI)
function N(x){
 const a=Math.abs(x),t=1/(1+.2316419*a)
 const p=pdf(a)*t*(.31938153+t*(-.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))))
 return x<0?p:1-p
}
export function price(s,k,T,v,c,r=rate){
 const w=v*Math.sqrt(T), d=(Math.log(s/k)+r*T)/w+w/2
 return c*(s*N(c*d)-k*Math.exp(-r*T)*N(c*(d-w)))
}
export function iv(s,k,T,p,c){
 let a=.005,b=5
 if(!(T>0&&p>price(s,k,T,a,c)&&p<price(s,k,T,b,c)))return null
 for(let i=0;i<32;i++){
  const m=(a+b)/2
  if(price(s,k,T,m,c)<p)a=m;else b=m
 }
 return (a+b)/2
}
export function greeks(s,k,T,v,c){
 const z=Math.sqrt(T), w=v*z,d=(Math.log(s/k)+rate*T)/w+w/2,e=d-w
 const D=k*Math.exp(-rate*T), n=pdf(d), G=n/(s*w), V=s*n*z
 const dt=rate/w-e/(2*T)
 return {
  delta:c*N(c*d),gamma:G,vega:V/100,theta:(-s*n*v/(2*z)-c*rate*D*N(c*e))/365,
  rho:c*T*D*N(c*e)/100,vanna:-n*e/v/100,charm:-n*dt*60/YEAR,
  vomma:V*d*e/v/1e4,veta:V*(d*dt-1/(2*T))*60/YEAR/100,
  speed:-G*(1+d/w)/s,color:G*(d*dt+1/(2*T))*60/YEAR,
  zomma:G*(d*e-1)/v/100,ultima:V*((d*e)**2-d*d-e*e-d*e)/v**2/1e6
 }
}
export function project(s,k,T,v,c){
 const delta=(x,u,t)=>c*N(c*((Math.log(x/k)+rate*t)/(u*Math.sqrt(t))+u*Math.sqrt(t)/2))
 const base=delta(s,v,T)
 return [.1,-.1,.25,-.25,.5,-.5,1,-1].map(x=>delta(s+x,v,T)-base)
 .concat([.01,-.01].map(x=>v+x>0?delta(s,v+x,T)-base:null),
 [60,300].map(x=>T>x/YEAR?delta(s,v,T-x/YEAR)-base:null))
}
export function calculate(s,T,q,now){
 const {k,c,bid:b,ask:a}=q
 if(!(a>b&&b>0))return {reason:'market'}
 if(!(+q.biddate>0&&+q.askdate>0)||Math.max(+q.biddate,+q.askdate)>now+1000||
 now-Math.min(+q.biddate,+q.askdate)>5000)return {reason:'age'}
 const mid=(a+b)/2
 const v=iv(s,k,T,mid,c)
 if(!v)return {reason:'bounds'}
 const g=greeks(s,k,T,v,c)
 const reason=(a-b)/mid>.15?'spread':g.vega<.005?'lowVega':null
 return {iv:v,...g,reason,shock:reason?null:project(s,k,T,v,c)}
}
