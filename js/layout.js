'use strict';
/**
 * VERTICAL FIRST — palco, projeção e zonas de layout (funções puras).
 *
 * A aeronave e o cenário são os protagonistas (direção minimalista da
 * PR #9): este módulo só decide ONDE as coisas ficam e qual vfov a
 * câmera usa em telas estreitas. Nenhuma regra de voo/combate muda aqui:
 * trava de míssil 1,15 s, reposição de 45 s e partículas 260/40/200
 * vivem nos sistemas e não são tocados.
 *
 * Constantes de calibração (ajustar após o playtest no S20 FE):
 * os tetos de vfov e o teto de aspecto do palco são números únicos,
 * nomeados, exatamente para isso.
 */
const VERTICAL_STAGE_MIN_ASPECT=0.45;   // 9:20 — mais estreito vira letterbox
const VERTICAL_STAGE_MAX_ASPECT=0.75;   // teto do palco (PC 1920x1080 -> 810x1080)
const VFOV_CAP_CHASE_DEG=94;            // teto vfov perseguição
const VFOV_CAP_COCKPIT_DEG=98;          // teto vfov cockpit
const VFOV_CAP_MENU_DEG=88;             // teto vfov menu/cinema
const CHASE_PITCH_UP_MAX_DEG=11;        // avião no terço inferior (retrato)
const CHASE_DIST_MUL_MAX=1.35;          // câmera um pouco mais longe em retrato
const HUD_MAX_PIXELS=1.4e6;             // teto próprio do Canvas2D do HUD
const LANDSCAPE_ASPECT=1.07;            // >= isto: layout/FOV atuais bit-idênticos

/** Fator retrato 0..1: 0 em paisagem (>=1,07), 1 em 0,45 ou menos. */
function portraitFactor(aspect){
  return clamp((1.05-aspect)/0.6,0,1);
}
/**
 * Palco vertical centrado, sem distorção. Celular deitado (pointer
 * coarse e altura baixa) usa a tela inteira — quem deita o aparelho não
 * é punido; PC/tablet em paisagem recebe a faixa vertical centralizada.
 */
function stageFor(vw,vh,coarse){
  vw=Math.max(2,vw||2);vh=Math.max(2,vh||2);
  const aspect=vw/vh;
  if(coarse&&aspect>VERTICAL_STAGE_MAX_ASPECT&&vh<=560)
    return {x:0,y:0,w:vw,h:vh,aspect,full:true};
  let w=Math.min(vw,vh*VERTICAL_STAGE_MAX_ASPECT);
  let h=Math.min(vh,w/VERTICAL_STAGE_MIN_ASPECT);
  w=Math.min(w,h*VERTICAL_STAGE_MAX_ASPECT);
  return {x:(vw-w)/2,y:(vh-h)/2,w,h,aspect:w/h,full:w===vw&&h===vh};
}
/** vfov (graus) para atingir um hfov alvo num aspecto estreito, com teto. */
function vfovForAspect(baseDeg,aspect,hTargetDeg,capDeg){
  if(!(aspect>0))return baseDeg;
  const need=2*Math.atan(Math.tan(hTargetDeg*DEG/2)/aspect)/DEG;
  return clamp(Math.max(baseDeg,need),baseDeg,capDeg);
}
function hfovDeg(vfovDeg,aspect){
  return 2*Math.atan(Math.tan(vfovDeg*DEG/2)*aspect)/DEG;
}
function chaseDistMul(aspect){
  return clamp(Math.pow(1/Math.max(aspect,0.2),0.35),1,CHASE_DIST_MUL_MAX);
}
/** Pitch-up alvo (rad) antes da suavização temporal e do fator look.yaw. */
function chasePitchUp(aspect){
  return portraitFactor(aspect)*CHASE_PITCH_UP_MAX_DEG*DEG;
}
/**
 * Sensibilidade de olhar normalizada por fração de tela, calibrada para
 * reproduzir os valores históricos em 780x360 (yaw 0,0052 / pitch
 * 0,0036 rad/px) e manter a mesma varredura fracionária em retrato.
 */
function lookSensitivity(stageW,stageH,hfov,vfov){
  const yaw=clamp((hfov/Math.max(stageW,1))*2.11,0.0022,0.013);
  const pitch=clamp((vfov/Math.max(stageH,1))*1.15,0.0014,0.009);
  return [yaw,pitch];
}
function rect(x,y,w,h){return {x,y,w,h,right:x+w,bottom:y+h,cx:x+w/2,cy:y+h/2};}
/**
 * Zonas de layout do palco — fonte única consumida por HUD, CSS (via
 * variáveis publicadas pelo shell) e testes. Origem no canto do palco.
 * Retrato: faixa superior segura, radar abaixo do objetivo, terço
 * central livre de controles, armas acima do cluster, touch só na
 * metade inferior. Paisagem: âncoras atuais (regressão zero).
 */
function layoutFor(stageW,stageH,insets,touch,hudScale){
  const w=stageW,h=stageH,aspect=w/h;
  const ins=insets||{},sat=ins.top||0,sab=ins.bottom||0,
        sal=ins.left||0,sar=ins.right||0;
  const portrait=aspect<LANDSCAPE_ASPECT;
  const scale=hudScale||1;
  const u=portrait?clamp(w/460,0.78,1.2)*scale
                  :clamp(Math.min(w,h*1.65)/920,0.52,1.2)*scale;
  const cx=w/2,cy=h/2;
  // Cluster de combate (mesma geometria do CSS touch).
  const small=portrait?clamp(w*0.135,50,60):52;
  const fire=portrait?clamp(w*0.18,66,84):72;
  const gap=portrait?7:8;
  const clusterW=small+gap+fire,clusterH=3*small+2*gap;
  const cluster=rect(w-sar-(portrait?10:14)-clusterW,
                     h-sab-(portrait?12:16)-clusterH,clusterW,clusterH);
  const stickSize=portrait?clamp(w*0.37,132,168):Math.min(150,h*0.42);
  const stick=rect(sal+(portrait?12:16),h-sab-(portrait?12:16)-stickSize,
                   stickSize,stickSize);
  const rudder=rect(stick.x,stick.y-8-36,stickSize,36);
  const thrH=portrait?clamp(h*0.20,148,190):Math.min(168,h*0.47);
  const throttle=rect(stick.right+(portrait?10:12),
                      h-sab-(portrait?12:16)-thrH,44,thrH);
  const boost=rect(throttle.x,throttle.y-8-48,44,48);
  const utilW=4*48+3*6;
  const util=rect(w-sar-12-utilW,sat+(portrait?10:64),utilW,44);
  const topBar=rect(sal+12,sat+10,120,44);
  const headingY=portrait?sat+72:32*u;
  const alertY=portrait?sat+102:headingY+34*u;
  const objective=portrait
    ?rect(cx-w*0.39,sat+116,w*0.78,30)
    :rect(cx-Math.min(560,w*0.52)/2,sat+16,Math.min(560,w*0.52),36);
  const radarR=portrait?clamp(w*0.11,38,64):clamp(50*u,26,62);
  const radarCx=portrait?sal+12+radarR:16*u+radarR;
  const radarCy=portrait?sat+148+radarR:64+radarR;
  const numY=portrait?h*0.44:cy;
  const numW=portrait?104:120;
  const speed=portrait?rect(sal+8,numY-26,numW,52)
                      :rect(cx-w*0.19-60,cy-26,120,52);
  const altitude=portrait?rect(w-sar-8-numW,numY-26,numW,52)
                         :rect(cx+w*0.19-60,cy-26,120,52);
  const weaponsW=clamp(clusterW+24,140,240);
  const weapons=portrait
    ?rect(w-sar-12-weaponsW,cluster.y-46,weaponsW,38)
    :rect(w-16*u-(touch?Math.min(248,w*0.32):0)-320,h-20*u-14,320,28);
  const toast=portrait?rect(cx-w*0.41,Math.min(h*0.68,weapons.y-36,boost.y-36),w*0.82,28)
                      :rect(cx-Math.min(520,w*0.42)/2,h-sab-58,Math.min(520,w*0.42),28);
  const lookZone=portrait
    ?rect(w*0.18,sat+56,w*0.82,Math.max(0,h*0.66-sat-56))
    :rect(w*0.52,0,w*0.48,h);
  return {
    w,h,aspect,portrait,u,cx,cy,
    insets:{top:sat,bottom:sab,left:sal,right:sar},
    heading:rect(cx-80,headingY-14,160,28),
    alert:rect(cx-110,alertY-13,220,26),
    objective,radar:{cx:radarCx,cy:radarCy,r:radarR,
                     x:radarCx-radarR,y:radarCy-radarR,
                     w:radarR*2,h:radarR*2,
                     right:radarCx+radarR,bottom:radarCy+radarR},
    speed,altitude,weapons,toast,lookZone,
    touch:{stick,rudder,throttle,boost,cluster,util,topBar,
           small,fire,gap,stickSize},
    menuAircraftBand:rect(0,h*0.22,w,h*0.22),
    centreThird:rect(0,h/3,w,h/3),
    fontMain:Math.round(24*u*(portrait?26/24:1)),
    fontFloor:portrait?9:7
  };
}
