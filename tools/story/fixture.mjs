import {validate,visible} from '../../storyheaven/play/engine.mjs'
export function fixture({meta,graph,scenes}){
  const titles=[meta.title,'퇴사자의 책상에 매일 꽃이 핀다','야근 수당을 돌려주는 자판기','사장님은 지하 4층을 모른다','아버지가 돌아가신 뒤 매달 용돈을 보내신다','동생의 졸업사진에 내가 두 명이다','우리 집 식탁에는 매주 한 자리가 는다','엄마의 장바구니에 담긴 집','정류장에 내 분실물만 쌓인다','달력에서 사라진 장날','이웃이 내 꿈을 중고로 팔았다','반송된 우편물 속 우리 동네','국립중앙박물관에 내 유골이 전시됐다','봉수대가 한 번 더 울렸다','왕의 밥상에 놓인 내 수저','장부에서 지워진 역관','내일의 사과를 배달합니다','수명을 빌려주는 도서관','비밀번호를 잊은 복제인간','화성에서 돌아온 월세 고지서']
  const ideas=titles.map((title,i)=>({id:'I'+String(i+1).padStart(2,'0'),title,category:['직장','가족','지역 생활','한국사','근미래'][Math.floor(i/4)],
    firstThreeLines:[['퇴근 버튼 위에 손을 올렸다.','죽은 팀장이 부탁한 일이었다.','마감까지 10분.'],['아버지 장례비를 다 갚은 날이었다.','통장에 5만 원이 들어왔다.','보낸 분은 아빠, 메모는 ‘밥 먹었니’였다.'],['전시실에서 내 이름을 봤다.','바로 옆에 유골 한 구가 누워 있었다.','왼쪽 손목에는 어제 내가 부러뜨린 시계가 있었다.']][[0,4,12].indexOf(i)]||[title+'.','사진을 찍어 어머니에게 보냈다.','답장은 딱 한 글자였다.'],
    centralQuestion:title+'의 이유는?',want:'기억을 확인한다',deadline:'오늘 마감 전',cost:'가족의 신뢰',uniqueMechanism:title+'의 기록 추적',similarTo:[],difference:'일상 물건이 증거가 된다'}))
  const truths=['윤서가 관행을 끝내려고 남긴 예약 메시지다.','동료가 대신 쓴 편지다.','지난달의 미발송 기록이 복원됐다.','예약 송금','동생의 약속','아버지와 이름이 같은 친구','미래의 발굴','신분을 빌린 사람','가상의 기획 전시']
  const endings=truths.map((truth,i)=>({ideaId:['I01','I05','I13'][Math.floor(i/3)],endingId:'E'+(i+1),truth,misconception:'기록의 작성 시점과 전달 시점을 혼동했다.',clues:['날짜','서명'],decision:'기록을 공개한다',loss:'익명성',lastImage:'빈 이름칸',weakestPoint:'시간 설명 필요'}))
  const first=validate({graph,meta,scenes})[0]
  return {ideas,endings,graph,design:{truth:truths[0],timeline:['대리 입력 관행','윤서의 예약','21시 입력','새벽 입실과 사망','교체일 마감'],characters:[{name:'지안',want:'방을 지킨다',secret:'대리 입력',knows:'당일 저녁',boundary:'죽음을 예견하지 않는다'}],clues:[{source:'메신저',first:'유령',reversal:'예약',setup:'intro',payoff:'desk'}],beats:Object.entries(scenes).map(([nodeId,s])=>({nodeId,known:s.time,goal:s.title,obstacle:'마감',change:s.blocks.at(-1).text,question:'어떤 기록을 남길까?'}))},
    draft:{openings:[scenes.intro.blocks[0].text,'아침부터 퇴근을 부탁받았다.','내가 남긴 발자국만 정문까지 이어졌다.'],selected:0,scenes},
    blind:{surprise:'농담이 진술 요청으로 바뀐다.',responses:first.nodes.map(nodeId=>({nodeId,prediction:'다음 기록을 확인한다',stopReason:'예제용 응답',desire:'책임을 확인한다',expected:visible(scenes[nodeId],first.flags)[0].text}))},
    review:{issues:[],scores:['도입','인물 욕망','개연성','선택의 무게','결말 여운'].map((criterion,i)=>({criterion,score:3,evidence:['intro 사망한 발신자','hide 기숙사 열쇠','desk 예약 발송','final 이의 마감','close 커서'][i]}))},
    promo:['빈 의자에 걸린 사원증. 죽은 팀장이 퇴근을 부탁했다. · 스토리천국','30초 영상 초안 · 0~5초 빈 사무실. 5~15초 예약 메시지. 15~25초 밤 9시 퇴근과 새벽 2시 13분 입실 대조. 25~30초 당신은 그날의 기록에 서명하시겠습니까?','경비실의 아침','눈을 밀다가 정문에서 발자국 한 줄을 봤다. 오늘은 아무도 안 온댔는데. 경비실 창문 너머로 김 대리가 보였다. 손을 흔들자 그제야 내 쪽을 봤다. 나는 삽을 내려놓고 종이컵 두 개에 커피를 따랐다. 한 달 전에는 불이 켜진 층을 올려다보기만 했다. 오늘은 엘리베이터를 탔다.']}
}
