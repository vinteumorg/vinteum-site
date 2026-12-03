import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';
const moduleUrl=new URL('../src/lib/ghost/comments.ts',import.meta.url);
const implementation=existsSync(moduleUrl)?await import(pathToFileURL(moduleUrl.pathname).href):{};

test('comments are disabled unless explicitly enabled',()=>{
 assert.equal(typeof implementation.getCommentsOrigin,'function','the comments configuration must exist');
 assert.equal(implementation.getCommentsOrigin({}),null);
 assert.equal(implementation.getCommentsOrigin({GHOST_COMMENTS_ENABLED:'false',GHOST_URL:'https://blog.example.org'}),null);
 assert.equal(implementation.getCommentsOrigin({GHOST_COMMENTS_ENABLED:'1',GHOST_URL:'https://blog.example.org'}),null);
});

test('only a configured HTTPS origin or loopback development origin is accepted',()=>{
 for(const value of ['javascript:alert(1)','http://blog.example.org','https://user:pass@blog.example.org','https://blog.example.org/path','https://blog.example.org?key=secret','https://blog.example.org#token','not a URL']){
  assert.equal(implementation.getCommentsOrigin({GHOST_COMMENTS_ENABLED:'true',GHOST_COMMENTS_ORIGIN:value}),null,value);
 }
 assert.equal(implementation.getCommentsOrigin({GHOST_COMMENTS_ENABLED:'true',GHOST_URL:'https://blog.example.org/'}),'https://blog.example.org');
 assert.equal(implementation.getCommentsOrigin({GHOST_COMMENTS_ENABLED:'true',GHOST_COMMENTS_ORIGIN:'http://127.0.0.1:3391'}),'http://127.0.0.1:3391');
});

test('discussion URLs keep the Ghost post slug and use an explicit bridge marker',()=>{
 assert.equal(typeof implementation.buildCommentsUrl,'function');
 assert.equal(implementation.buildCommentsUrl('https://blog.example.org','bitcoin-privacy'),'https://blog.example.org/bitcoin-privacy/?vinteum_comments=1');
 const src=implementation.buildCommentsUrl('https://blog.example.org','bitcoin-privacy',{source:'linkedin',medium:'social',campaign:'deep-dive',referrer:'www.linkedin.com'});
 assert.equal(src,'https://blog.example.org/bitcoin-privacy/?vinteum_comments=1&signup_source=linkedin&signup_medium=social&signup_campaign=deep-dive&signup_referrer=www.linkedin.com');
 for(const slug of ['', '../admin','a/b','a?token=secret','%2e%2e','bad#fragment'])assert.equal(implementation.buildCommentsUrl('https://blog.example.org',slug),null);
});

test('resize messages are bounded and strictly typed',()=>{
 assert.equal(typeof implementation.getCommentsFrameHeight,'function');
 assert.equal(implementation.getCommentsFrameHeight({type:'vinteum:comments:resize',height:700}),700);
 for(const data of [null,{},'700',{type:'other',height:700},{type:'vinteum:comments:resize',height:'700'},{type:'vinteum:comments:resize',height:NaN}])assert.equal(implementation.getCommentsFrameHeight(data),null);
 assert.equal(implementation.getCommentsFrameHeight({type:'vinteum:comments:resize',height:1}),320);
 assert.equal(implementation.getCommentsFrameHeight({type:'vinteum:comments:resize',height:90000}),12000);
});

function loadCommentsComponent(locale='en'){
 const file=new URL('../src/app/components/blog/BlogComments.tsx',import.meta.url);
 assert.ok(existsSync(file),'the article comments component must exist');
 const messages=JSON.parse(readFileSync(new URL('../src/i18n/locales/'+locale+'.json',import.meta.url),'utf8'));
 const source=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const loadedModule={exports:{}};const nodeRequire=createRequire(import.meta.url);
 const context={useLanguage:()=>({locale:locale==='pt'?'BR':'EN',t:key=>key.split('.').reduce((value,k)=>value?.[k],messages)??key})};
 new Function('require','module','exports',source)(id=>id==='@/contexts/LanguageContext'?context:id==='@/lib/ghost/comments'?implementation:id==='@/lib/newsletter/signup-attribution'?nodeRequire('../src/lib/newsletter/signup-attribution.ts'):nodeRequire(id),loadedModule,loadedModule.exports);
 return loadedModule.exports.BlogComments;
}

test('article comments are opt-in and never load an account frame during server rendering',()=>{
 const Component=loadCommentsComponent();
 const html=renderToStaticMarkup(React.createElement(Component,{origin:'https://blog.example.org',slug:'bitcoin-privacy'}));
 assert.match(html,/Show comments/);
 assert.match(html,/id="ghost-comments"/);
 assert.doesNotMatch(html,/<iframe|<script|type="email"/);
 assert.doesNotMatch(html,/blog\.comments\./);
});

test('signup explicitly includes the default newsletters and refuses unknown configuration',async()=>{
 const {getSignupNewsletters}=await import('../deploy/ghost-comments-theme/assets/contract.js');
 assert.deepEqual(getSignupNewsletters([{name:'Vinteum',subscribe_on_signup:true}]),[{name:'Vinteum'}]);
 assert.deepEqual(getSignupNewsletters([{name:'Vinteum',subscribe_on_signup:true},{name:'Optional',subscribe_on_signup:false}]),[{name:'Vinteum'}]);
 for(const newsletters of [null,{},[],[{name:'Other',subscribe_on_signup:false}],[{subscribe_on_signup:true}],[{name:'Vinteum',subscribe_on_signup:'true'}]])assert.equal(getSignupNewsletters(newsletters),null);
});

test('native comment signup uses the same bounded attribution labels as site forms',async()=>{
 const {getCommentSignupLabels}=await import('../deploy/ghost-comments-theme/assets/contract.js');
 assert.equal(typeof getCommentSignupLabels,'function');
 assert.deepEqual(getCommentSignupLabels('?signup_source=linkedin&signup_campaign=deep-dive&token=secret&email=private@example.org','bitcoin-privacy'),['signup:comments','signup-page:/blog/bitcoin-privacy','signup-source:linkedin','signup-campaign:deep-dive']);
 assert.deepEqual(getCommentSignupLabels('?signup_source=private@example.org&signup_referrer=https://secret.example/path','bitcoin-privacy'),['signup:comments','signup-page:/blog/bitcoin-privacy','signup-source:unknown']);
});

test('native dark comments iframe has an explicit canvas and neutral color scheme',()=>{
 const css=readFileSync(new URL('../deploy/ghost-comments-theme/assets/bridge.css',import.meta.url),'utf8');
 assert.match(css,/#ghost-comments-root iframe\s*\{[^}]*color-scheme:normal;[^}]*background:#0e0f0e/);
});

test('signup copy discloses newsletter enrollment and offers independent opt-out',()=>{
 const template=readFileSync(new URL('../deploy/ghost-comments-theme/post.hbs',import.meta.url),'utf8');
 assert.match(template,/also subscribes you to our newsletter/);
 assert.match(template,/id="unsubscribe"/);
 assert.match(template,/stop newsletter emails and keep commenting/);
 assert.doesNotMatch(template,/comment-only|does not subscribe|Subscribe separately/);
 for(const locale of ['en','pt']){
  const messages=JSON.parse(readFileSync(new URL('../src/i18n/locales/'+locale+'.json',import.meta.url),'utf8'));
  assert.match(messages.blog.comments.privacy,/newsletter/);
 }
});
