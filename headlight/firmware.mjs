import {headlightRuntime} from '../firmware/generate.mjs'
import {scenarios} from './reference.mjs'
import {verifyHeadlight} from './controller.mjs'
export function headlightFiles(source,spec){
 const v=verifyHeadlight(source,spec)
 if(!v.passed)throw Error(v.error||'自动大灯软件测试未通过')
 const cases=scenarios(spec)
 const code=cases.map(({rows},i)=>'    lamp_init(&s);\n'+rows.map(({now,lux,valid,on,fault,since},j)=>
 '    y = lamp_step(&s, '+lux+', '+valid+', '+now+');\n    if (y.on != '+on+' || y.fault != '+fault+' || y.next_exit_at != '+since+') { fputs("FAIL: '+(i+1)+' / '+(j+1)+'\\n",stderr); return 1; }').join('\n')).join('\n')
 const success='PASS: '+cases.length+' headlight scenarios'
 const test=`#include "lamp.h"
#include <stdio.h>
int main(void)
{
    LampState s;
    LampOutput y;
${code}
    puts("${success}");
    return 0;
}
`
 return {files:{...headlightRuntime(source),'test_lamp.c':test},success}
}
