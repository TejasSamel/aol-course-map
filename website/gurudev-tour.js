/* Published tour itinerary, not live location tracking. */
(function(root){
  const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  function indiaDay(now=new Date()){
    const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(x=>[x.type,x.value]));
    return p.year+'-'+p.month+'-'+p.day;
  }
  function validDate(s){
    if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
    const d=new Date(s+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s;
  }
  function dateText(s,e,year){
    const a=s.split('-').map(Number), b=e.split('-').map(Number);
    const day=(v,showYear)=>v[2]+' '+MONTHS[v[1]-1]+(showYear?' '+v[0]:'');
    const cross=a[0]!==b[0], other=a[0]!==year||b[0]!==year;
    if(s===e)return day(a,other);
    if(a[0]===b[0]&&a[1]===b[1])return a[2]+'–'+day(b,other);
    return day(a,cross||other)+' – '+day(b,cross||other);
  }
  function groupVisits(data,today=indiaDay()){
    if(!data||!Array.isArray(data.visits)||!validDate(data.verified_date))throw Error('Invalid schedule');
    const groups=new Map();
    for(const row of data.visits){
      if(!row||typeof row.place!=='string'||!row.place.trim()||typeof row.country!=='string'||!row.country.trim()||!validDate(row.start)||!validDate(row.end)||row.end<row.start)throw Error('Invalid visit');
      const pin=row.lat!=null||row.lng!=null;
      if(pin&&(!Number.isFinite(row.lat)||!Number.isFinite(row.lng)||Math.abs(row.lat)>90||Math.abs(row.lng)>180))throw Error('Invalid location');
      if(row.end<today)continue;
      const k=row.place.trim().toLowerCase()+'|'+row.country.trim().toLowerCase();
      if(!groups.has(k))groups.set(k,{place:row.place.trim(),country:row.country.trim(),lat:row.lat,lng:row.lng,visits:[]});
      const group=groups.get(k);
      if(group.lat!==row.lat||group.lng!==row.lng)throw Error('Inconsistent location');
      if(!group.visits.some(v=>v.start===row.start&&v.end===row.end))group.visits.push({start:row.start,end:row.end});
    }
    return [...groups.values()].map(g=>({...g,visits:g.visits.sort((a,b)=>a.start.localeCompare(b.start)||a.end.localeCompare(b.end))})).sort((a,b)=>a.visits[0].start.localeCompare(b.visits[0].start)||a.place.localeCompare(b.place));
  }
  if(typeof module==='object'&&module.exports){module.exports={indiaDay,dateText,groupVisits};return;}
  const doc=root.document;
  const trigger=()=>doc.getElementById('gurudevFilterOption');
  const status=doc.getElementById('gurudevTourStatus');
  let tourMap=null, tourLayer=null, savedView=null, markers=[], groups=[], generation=0, queued=false, frame=0, settleTimer=0, resizeObserver=null;
  const isActive=()=>doc.body.classList.contains('gurudev-tour-active');
  const year=()=>Number(indiaDay().slice(0,4));
  const dateParts=g=>g.visits.map(v=>dateText(v.start,v.end,year()));
  const dates=g=>dateParts(g).join(' · ');
  const text=(tag,value,cls)=>{const el=doc.createElement(tag);el.textContent=value;if(cls)el.className=cls;return el;};
  function labelIcon(group){
    const wrap=doc.createElement('div');
    const leader=doc.createElement('span');leader.className='tour-map-leader';leader.hidden=true;wrap.append(leader);
    const anchor=doc.createElement('span');anchor.className='tour-map-anchor';anchor.hidden=true;wrap.append(anchor);
    const card=doc.createElement('span');card.className='tour-map-label'+(group.regionOnly?' tour-map-label--region':'');
    if(group.regionOnly)card.title=group.place+' — state-level schedule; city not specified';
    const photo=doc.createElement('img');photo.src='gurudev-portrait.jpg';photo.alt='';
    const body=doc.createElement('span');body.className='tour-map-label-body';
    const ranges=doc.createElement('small');
    dateParts(group).forEach(value=>{
      const part=text('span',value,'tour-date-range'+(value.length>23?' tour-date-long':''));
      ranges.append(part);
    });
    body.append(text('strong',group.place),ranges);
    card.append(photo,body);wrap.append(card);
    return L.divIcon({className:'tour-map-marker',html:wrap,iconSize:[1,1],iconAnchor:[0,0]});
  }
  function pack(){
    if(!tourMap||!isActive())return;
    if(tourMap._animatingZoom||tourMap._panAnim?._inProgress){clearTimeout(settleTimer);settleTimer=setTimeout(schedulePack,200);return;}
    const bounds=tourMap.getContainer().getBoundingClientRect(),size={x:bounds.width,y:bounds.height},visible=[];
    if(size.x<=0||size.y<=0)return;
    for(const marker of markers){
      const el=marker.getElement(),card=el?.querySelector('.tour-map-label');
      if(!card)continue;
      // Use the rendered anchor rather than a cached Leaflet projection. On mobile
      // the dynamic viewport and footer can resize between fitBounds and paint.
      const anchorRect=el.getBoundingClientRect();
      const p={x:anchorRect.left-bounds.left,y:anchorRect.top-bounds.top};
      const on=p.x>=0&&p.x<=size.x&&p.y>=0&&p.y<=size.y;
      el.style.visibility=on?'':'hidden';if(!on)continue;
      const img=card.querySelector('img');
      visible.push({el,card,regionOnly:marker.group.regionOnly,key:marker.group.place+'|'+marker.group.country,ax:p.x,ay:p.y,w:card.offsetWidth+1,h:card.offsetHeight+1,px:img.offsetLeft+img.offsetWidth/2,py:img.offsetTop+img.offsetHeight/2});
    }
    if(!visible.length)return;
    const obstacles=[...doc.querySelectorAll('.course-control-dock,.map-actions,#map .leaflet-control-attribution,#coursePandaInstall')].filter(el=>!el.hidden&&el.getClientRects().length).map(el=>{
      const b=el.getBoundingClientRect();
      return {x:b.left-bounds.left,y:b.top-bounds.top,w:b.width,h:b.height};
    });
    const placements=packAshramCards(visible,size.x,size.y,obstacles);
    for(const item of visible){
      const p=placements.get(item.key);if(!p)continue;
      const x=p.x-item.ax,y=p.y-item.ay,dx=x+item.px,dy=y+item.py,length=Math.hypot(dx,dy);
      item.card.style.left=x+'px';item.card.style.top=y+'px';
      const leader=item.el.querySelector('.tour-map-leader'),anchor=item.el.querySelector('.tour-map-anchor');
      leader.hidden=anchor.hidden=item.regionOnly||length<6;leader.style.width=length+'px';leader.style.transform='rotate('+Math.atan2(dy,dx)+'rad)';
    }
  }
  function schedulePack(){if(!queued){queued=true;frame=requestAnimationFrame(()=>{queued=false;pack();});}}
  function settledPack(){
    schedulePack();clearTimeout(settleTimer);settleTimer=setTimeout(schedulePack,180);
  }
  // No city is published for Kerala. This is a broad state label, not a
  // predicted venue; hide the point and connector for region-only labels.
  function displayPoint(group){
    if(Number.isFinite(group.lat))return [group.lat,group.lng];
    if(group.place.toLowerCase()==='kerala')return [10.85,76.27];
    return null;
  }
  function showStatus(){
    const unlocated=groups.filter(group=>!displayPoint(group));
    status.textContent=unlocated.map(group=>group.place+' '+dates(group)).join(' · ');
    status.hidden=!unlocated.length;
  }
  function fit(){
    if(!tourMap||!isActive())return;
    const size=tourMap.getSize(), side=Math.min(72,Math.round(size.x*.23));
    const control=doc.querySelector('.course-control-dock').getBoundingClientRect();
    const mapRect=tourMap.getContainer().getBoundingClientRect();
    const bottom=size.x<=600?Math.min(Math.round(size.y*.52),Math.max(45,mapRect.bottom-control.top+12)):45;
    const snap=tourMap.options.zoomSnap;
    try{
      tourMap.options.zoomSnap=.25;
      if(markers.length)tourMap.fitBounds(L.latLngBounds(markers.map(m=>m.getLatLng())),{
        paddingTopLeft:[side,35],paddingBottomRight:[side,bottom],maxZoom:6,animate:false
      });
      else tourMap.setView([23,78],4,{animate:false});
    }finally{tourMap.options.zoomSnap=snap;}
    settledPack();
  }
  async function open(){
    if(isActive()||typeof map==='undefined'||!map)return;
    const token=++generation;
    // The course map remains mounted: save the camera and give the tour its own
    // marker pane, rather than creating another map or tile layer.
    tourMap=map;
    savedView={center:tourMap.getCenter(),zoom:tourMap.getZoom(),overview:typeof indiaOverviewActive!=='undefined'&&indiaOverviewActive};
    doc.body.classList.add('gurudev-tour-active');
    stopMapMotion(tourMap);
    tourMap.closePopup();
    if(trigger())trigger().checked=true;
    status.textContent='Loading schedule…';status.hidden=false;
    const pane=tourMap.getPane('gurudevTourPane')||tourMap.createPane('gurudevTourPane');
    pane.style.zIndex='650';pane.style.pointerEvents='none';
    tourMap.getPane('userLocationPane')?.classList.add('tour-hide-course-pane');
    tourLayer=L.layerGroup().addTo(tourMap);
    tourMap.on('moveend zoomend resize',settledPack);
    if(typeof ResizeObserver==='function'){
      resizeObserver=new ResizeObserver(()=>{if(tourMap&&isActive())settledPack();});
      resizeObserver.observe(tourMap.getContainer());
      resizeObserver.observe(doc.querySelector('.course-control-dock'));
    }
    try{
      const response=await fetch('gurudev-tour.json',{cache:'no-cache'});if(!response.ok)throw Error('Schedule unavailable');
      const data=await response.json(),nextGroups=groupVisits(data);
      if(token!==generation||!isActive())return;
      groups=nextGroups.filter(group=>group.country.toLowerCase()==='india');
      for(const group of groups){
        const point=displayPoint(group);
        if(point){
          const displayGroup={...group,regionOnly:!Number.isFinite(group.lat)};
          const marker=L.marker(point,{pane:'gurudevTourPane',icon:labelIcon(displayGroup),interactive:false,keyboard:false});
          marker.group=displayGroup;marker.addTo(tourLayer);markers.push(marker);
        }
      }
      showStatus();
      if(!groups.length){status.textContent='No upcoming published visits in India.';status.hidden=false;}
      fit();
    }catch(error){
      if(token!==generation||!isActive())return;
      status.textContent='Tour schedule unavailable. Please try again.';status.hidden=false;
    }
  }
  function close(restoreFocus=true,resetCategory=false,sync=true){
    if(!isActive())return;
    generation++;
    if(frame)cancelAnimationFrame(frame);queued=false;frame=0;clearTimeout(settleTimer);
    if(resizeObserver){resizeObserver.disconnect();resizeObserver=null;}
    if(tourMap){
      tourMap.off('moveend zoomend resize',settledPack);
      if(tourLayer){tourLayer.clearLayers();tourMap.removeLayer(tourLayer);tourLayer=null;}
      // Restore the saved fractional zoom without invoking the course fit logic.
      if(savedView){
        stopMapMotion(tourMap);
        const snap=tourMap.options.zoomSnap;
        const fitting=typeof fittingIndiaOverview!=='undefined'?fittingIndiaOverview:false;
        try{
          if(typeof fittingIndiaOverview!=='undefined')fittingIndiaOverview=true;
          tourMap.options.zoomSnap=0;
          tourMap.setView(savedView.center,savedView.zoom,{animate:false});
          if(typeof indiaOverviewActive!=='undefined')indiaOverviewActive=savedView.overview;
        }finally{
          tourMap.options.zoomSnap=snap;
          if(typeof fittingIndiaOverview!=='undefined')fittingIndiaOverview=fitting;
        }
      }
    }
    tourMap=null;savedView=null;markers=[];groups=[];
    status.hidden=true;status.textContent='';doc.body.classList.remove('gurudev-tour-active');
    if(resetCategory&&typeof selectedCourseCategories!=='undefined')
      selectedCourseCategories=new Set([...doc.querySelectorAll('#courseFilterOptions input[data-course-category]')].map(input=>input.value));
    if(sync&&typeof updateCourseFilterLabel==='function')updateCourseFilterLabel();
    // Refresh only the course presentation at the restored camera, not the feed.
    if(sync&&typeof renderMarkers==='function'&&typeof allCourses!=='undefined'&&allCourses.length)renderMarkers({viewportOnly:true});
    if(typeof scheduleCourseLabelLayout==='function')scheduleCourseLabelLayout();
    if(typeof scheduleAshramMarkerLayout==='function')scheduleAshramMarkerLayout();
    if(restoreFocus)trigger()?.focus({preventScroll:true});
  }
  // Gurudev participates in the same native radio group as the courses, but
  // does not become a source-data category. Retapping returns to All.
  doc.addEventListener('click',event=>{
    if(event.target.id==='gurudevFilterOption'){
      if(isActive())close(true,true);
      else open();
      return;
    }
    if(!isActive()||event.target.closest('#courseFilterOptions'))return;
    if(event.target.closest('#nearMeBtn,.course-control-dock button,.course-control-dock input,.course-control-dock [role="button"]'))close(false);
  },true);
  doc.addEventListener('focusin',event=>{
    if(isActive()&&event.target.id==='searchInput')close(false);
  },true);
  doc.addEventListener('change',event=>{
    if(event.target.id==='gurudevFilterOption'){
      if(event.target.checked&&!isActive())open();
      return;
    }
    if(isActive()&&event.target.name==='course-type-filter'&&event.target.checked)close(false,false,false);
    else if(isActive()&&event.target.closest('.course-control-dock'))close(false);
  },true);
  doc.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&isActive()){event.preventDefault();close(true,true);}
  });
})(typeof window==='object'?window:globalThis);
