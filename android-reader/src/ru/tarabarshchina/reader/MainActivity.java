package ru.tarabarshchina.reader;

import android.app.*;
import android.content.*;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.*;
import android.provider.OpenableColumns;
import android.text.TextUtils;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.regex.*;

public class MainActivity extends Activity {
    private static final int PICK=20, LIMIT=24*1024*1024;
    private LinearLayout root,bar; private WebView web;
    private android.content.SharedPreferences prefs;
    private String current=null, pending=null;
    private final ArrayList<String> chapters=new ArrayList<>();
    private boolean dark=true, reading=false, importing=false;
    private int size=20; private float leading=1.53f;
    private String family="serif";
    private int bg,fg,muted,edge;
    private Handler handler=new Handler(Looper.getMainLooper());
    private final Runnable saveLater=()->savePosition();
    private File dir;
    @Override public void onCreate(Bundle state){
        super.onCreate(state); prefs=getSharedPreferences("reader",MODE_PRIVATE);
        dir=new File(getFilesDir(),"books");dir.mkdirs();
        dark=prefs.getBoolean("dark",true);size=prefs.getInt("size",20);
        leading=prefs.getFloat("leading",1.53f);family=prefs.getString("family","serif");
        showLibrary(); if(!accept(getIntent())){
            String id=prefs.getString("last","");
            if(state!=null && state.getBoolean("reading") && file(id).isFile())open(id,true);
        }
    }
    @Override protected void onNewIntent(Intent i){super.onNewIntent(i);setIntent(i);accept(i);}
    @Override protected void onSaveInstanceState(Bundle b){savePosition();b.putBoolean("reading",reading);super.onSaveInstanceState(b);}
    @Override protected void onPause(){savePosition();super.onPause();}
    @Override public void onBackPressed(){if(reading)showLibrary();else super.onBackPressed();}
    private int dp(float x){return Math.round(x*getResources().getDisplayMetrics().density);}
    private File file(String id){return new File(dir,id+".md");}
    private String name(String id){return prefs.getString("name."+id,"Документ.md");}
    private void palette(){
        bg=Color.parseColor(dark?"#181818":"#faf7f0");
        fg=Color.parseColor(dark?"#cfcdc5":"#29251f");
        muted=Color.parseColor(dark?"#a5a29b":"#746b60");
        edge=Color.parseColor(dark?"#30302e":"#e7e0d4");
        getWindow().setStatusBarColor(bg);getWindow().setNavigationBarColor(bg);
        getWindow().getDecorView().setSystemUiVisibility(dark?0:View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|(Build.VERSION.SDK_INT>=26?View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR:0));
    }
    private TextView label(String t,int sp,int color){TextView v=new TextView(this);v.setText(t);v.setTextSize(sp);v.setTextColor(color);return v;}
    private TextView action(String text,String desc,Runnable r){
        TextView v=label(text,25,fg);v.setGravity(Gravity.CENTER);v.setContentDescription(desc);
        v.setMinWidth(dp(48));v.setMinHeight(dp(48));v.setOnClickListener(x->r.run());return v;
    }
    private void base(String title,boolean close){
        palette();root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setBackgroundColor(bg);
        bar=new LinearLayout(this);bar.setGravity(Gravity.CENTER_VERTICAL);bar.setPadding(dp(6),0,dp(6),0);
        if(close)bar.addView(action("×","Библиотека",()->showLibrary()));
        TextView t=label(title,close?18:24,fg);t.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        t.setSingleLine();t.setEllipsize(TextUtils.TruncateAt.END);t.setGravity(close?Gravity.CENTER:Gravity.START);
        if(!close)t.setPadding(dp(12),0,0,0);
        bar.addView(t,new LinearLayout.LayoutParams(0,dp(56),1));
        bar.addView(action("⋮","Настройки и действия",()->menu()));
        root.addView(bar,new LinearLayout.LayoutParams(-1,dp(56)));setContentView(root);
    }
    private void closeWeb(){handler.removeCallbacks(saveLater);savePosition();if(web!=null){web.destroy();web=null;}reading=false;}
    private void showLibrary(){
        closeWeb();current=null;base("Лист",false);
        TextView sub=label("Ваша библиотека · Markdown и TXT",14,muted);
        sub.setPadding(dp(16),dp(10),dp(16),dp(16));root.addView(sub);
        TextView open=label("＋  Открыть файл",18,fg);open.setGravity(Gravity.CENTER);
        open.setPadding(dp(12),dp(14),dp(12),dp(14));open.setBackgroundColor(edge);
        LinearLayout.LayoutParams op=new LinearLayout.LayoutParams(-1,-2);op.setMargins(dp(16),0,dp(16),dp(16));root.addView(open,op);
        open.setOnClickListener(v->pick());
        ScrollView scroll=new ScrollView(this);LinearLayout list=new LinearLayout(this);list.setOrientation(LinearLayout.VERTICAL);scroll.addView(list);
        root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        File[] files=dir.listFiles((d,n)->n.matches("[0-9a-f]{64}\\.md"));
        if(files==null||files.length==0){TextView e=label("Здесь будут ваши главы.\nОткройте скачанный файл или отправьте его сюда через меню «Поделиться».",17,muted);
          e.setPadding(dp(18),dp(24),dp(18),0);e.setLineSpacing(dp(4),1);list.addView(e);return;}
        Arrays.sort(files,(a,b)->Long.compare(b.lastModified(),a.lastModified()));
        for(File f:files){String id=f.getName().substring(0,64);
            LinearLayout row=new LinearLayout(this);row.setOrientation(LinearLayout.VERTICAL);row.setPadding(dp(18),dp(16),dp(18),dp(16));
            TextView title=label(name(id),18,fg);title.setMaxLines(2);title.setEllipsize(TextUtils.TruncateAt.END);row.addView(title);
            TextView meta=label(String.format(Locale.ROOT,"%.0f%% прочитано  ·  %d КБ",prefs.getFloat("fraction."+id,0)*100,Math.max(1,f.length()/1024)),13,muted);meta.setPadding(0,dp(5),0,0);row.addView(meta);
            row.setOnClickListener(v->open(id,true));row.setOnLongClickListener(v->{delete(id);return true;});
            list.addView(row);View line=new View(this);line.setBackgroundColor(edge);list.addView(line,new LinearLayout.LayoutParams(-1,dp(1)));
        }
    }
    private void delete(String id){new AlertDialog.Builder(this).setTitle("Удалить из библиотеки?").setMessage(name(id)+"\nОригинал в загрузках не изменится.")
        .setNegativeButton("Отмена",null).setPositiveButton("Удалить",(d,w)->{file(id).delete();prefs.edit().remove("name."+id).remove("scroll."+id).remove("fraction."+id).apply();showLibrary();}).show();}
    private void pick(){
        Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT);i.addCategory(Intent.CATEGORY_OPENABLE);i.setType("*/*");startActivityForResult(i,PICK);
    }
    @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);
        if(request==PICK&&result==RESULT_OK&&data!=null&&data.getData()!=null)importUri(data.getData());}
    private boolean accept(Intent i){
        if(i==null)return false; Uri u=null;
        if(Intent.ACTION_VIEW.equals(i.getAction()))u=i.getData();
        if(Intent.ACTION_SEND.equals(i.getAction())){u=(Uri)i.getParcelableExtra(Intent.EXTRA_STREAM);
            if(u==null&&i.getClipData()!=null&&i.getClipData().getItemCount()>0)u=i.getClipData().getItemAt(0).getUri();}
        if(u!=null){importUri(u);return true;}return false;
    }
    private String displayName(Uri u){try(Cursor c=getContentResolver().query(u,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)){
        if(c!=null&&c.moveToFirst()){String n=c.getString(0);if(n!=null&&!n.trim().isEmpty())return n;}
        }catch(Exception ignored){}return "Документ.md";}
    private void importUri(Uri u){
        if(importing){Toast.makeText(this,"Файл уже загружается",Toast.LENGTH_SHORT).show();return;}
        importing=true;Toast.makeText(this,"Открываю файл…",Toast.LENGTH_SHORT).show();
        new Thread(()->{
            File tmp=null;
            try{
                String n=displayName(u);
                try(InputStream in=getContentResolver().openInputStream(u); ByteArrayOutputStream out=new ByteArrayOutputStream()){
                    if(in==null)throw new IOException("Недоступный файл");byte[] b=new byte[16384];int k,total=0;
                    while((k=in.read(b))!=-1){total+=k;if(total>LIMIT)throw new IOException("Размер файла превышает 24 МБ");out.write(b,0,k);}
                    byte[] data=out.toByteArray();if(data.length==0)throw new IOException("Файл пуст");
                    String text=decode(data);if(text.indexOf('\0')>=0)throw new IOException("Выберите текстовый файл Markdown или TXT");
                    byte[] normalized=text.getBytes(StandardCharsets.UTF_8);
                    MessageDigest hash=MessageDigest.getInstance("SHA-256");hash.update(n.getBytes(StandardCharsets.UTF_8));hash.update((byte)0);byte[] digest=hash.digest(normalized);
                    StringBuilder idb=new StringBuilder();for(byte v:digest)idb.append(String.format(Locale.ROOT,"%02x",v&255));String id=idb.toString();
                    tmp=File.createTempFile("import-",".tmp",dir);try(FileOutputStream dst=new FileOutputStream(tmp)){dst.write(normalized);}
                    if(file(id).exists())tmp.delete();else if(!tmp.renameTo(file(id)))throw new IOException("Не удалось сохранить файл");
                    prefs.edit().putString("name."+id,n).apply();
                    runOnUiThread(()->{importing=false;open(id,true);});
                }
            }catch(Exception e){if(tmp!=null)tmp.delete();String msg=e.getMessage();runOnUiThread(()->{importing=false;new AlertDialog.Builder(this).setTitle("Не удалось открыть файл").setMessage(msg==null?"Попробуйте другой файл.":msg).setPositiveButton("Закрыть",null).show();});}
        }).start();
    }
    private static String decode(byte[] b)throws Exception{
        if(b.length>=2&&(b[0]&255)==255&&(b[1]&255)==254)return new String(b,2,b.length-2,java.nio.charset.StandardCharsets.UTF_16LE);
        if(b.length>=2&&(b[0]&255)==254&&(b[1]&255)==255)return new String(b,2,b.length-2,java.nio.charset.StandardCharsets.UTF_16BE);
        int start=b.length>=3&&(b[0]&255)==239&&(b[1]&255)==187&&(b[2]&255)==191?3:0;
        try{return StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(b,start,b.length-start)).toString();}
        catch(java.nio.charset.CharacterCodingException e){return new String(b,java.nio.charset.Charset.forName("windows-1251"));}
    }
    private String read(File f)throws IOException{try(InputStream in=new FileInputStream(f);ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[16384];int n;while((n=in.read(b))!=-1)out.write(b,0,n);return new String(out.toByteArray(),StandardCharsets.UTF_8);}}
    private void savePosition(){
        if(!reading||current==null||web==null)return;
        int y=web.getScrollY();int max=Math.max(1,Math.round(web.getContentHeight()*web.getScale())-web.getHeight());
        prefs.edit().putInt("scroll."+current,y).putFloat("fraction."+current,Math.min(1f,(float)y/max)).putString("last",current).apply();
    }
    private void open(String id,boolean resume){
        if(!file(id).isFile())return;
        closeWeb();current=id;reading=true;base(name(id),true);
        TextView loading=label("Открываю…",16,muted);loading.setGravity(Gravity.CENTER);root.addView(loading,new LinearLayout.LayoutParams(-1,0,1));
        int pos=resume?prefs.getInt("scroll."+id,0):0;float fraction=prefs.getFloat("fraction."+id,0);
        String theme=dark?"dark":"light";int fontSize=size;float spacing=leading;String ff=family;
        String token=UUID.randomUUID().toString();pending=token;
        new Thread(()->{
            try{
                ArrayList<String> outline=new ArrayList<>();String body=Markdown.render(read(file(id)),outline);
                File rendered=new File(getCacheDir(),"reader-"+token+".html");
                String doc=Markdown.page(body,theme,fontSize,spacing,ff);
                try(FileOutputStream out=new FileOutputStream(rendered)){out.write(doc.getBytes(StandardCharsets.UTF_8));}
                runOnUiThread(()->{
                    if(!reading||!id.equals(current)||!token.equals(pending)){rendered.delete();return;}
                    chapters.clear();chapters.addAll(outline);root.removeView(loading);
                    WebView w=new WebView(this);web=w;w.setBackgroundColor(bg);w.getSettings().setJavaScriptEnabled(true);
                    w.getSettings().setAllowFileAccess(true);w.getSettings().setAllowContentAccess(false);
                    w.getSettings().setAllowFileAccessFromFileURLs(false);w.getSettings().setAllowUniversalAccessFromFileURLs(false);
                    w.getSettings().setTextZoom(100);w.getSettings().setBuiltInZoomControls(false);w.setHorizontalScrollBarEnabled(false);
                    w.setVerticalScrollBarEnabled(false);w.setOverScrollMode(View.OVER_SCROLL_NEVER);
                    root.addView(w,new LinearLayout.LayoutParams(-1,0,1));
                    w.setWebViewClient(new WebViewClient(){
                        @Override public boolean shouldOverrideUrlLoading(WebView v,String url){return true;}
                        @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){return true;}
                        @Override public void onPageFinished(WebView v,String url){v.postDelayed(()->{if(web==v){v.scrollTo(0,pos);v.postDelayed(()->{if(web==v&&pos>0&&v.getScrollY()==0){int max=Math.max(0,Math.round(v.getContentHeight()*v.getScale())-v.getHeight());v.scrollTo(0,Math.round(max*fraction));}},180);}},100);}
                    });
                    w.setOnScrollChangeListener((v,x,y,ox,oy)->{if(web==w){handler.removeCallbacks(saveLater);handler.postDelayed(saveLater,450);}});
                    w.loadUrl(Uri.fromFile(rendered).toString());file(id).setLastModified(System.currentTimeMillis());
                    prefs.edit().putString("last",id).apply();
                });
            }catch(Exception e){runOnUiThread(()->{if(token.equals(pending)){showLibrary();Toast.makeText(this,"Не удалось прочитать документ",Toast.LENGTH_LONG).show();}});}
        }).start();
    }
    private void menu(){
        String[] items=reading?new String[]{"Найти в тексте","Оглавление","Настройки чтения","Открыть другой файл","Удалить из библиотеки"}:new String[]{"Открыть файл","Настройки чтения"};
        new AlertDialog.Builder(this).setItems(items,(d,i)->{if(!reading){if(i==0)pick();else settings();return;}
            if(i==0)find();else if(i==1)outline();else if(i==2)settings();else if(i==3)pick();else if(current!=null)delete(current);}).show();
    }
    private void find(){
        if(web==null)return;EditText input=new EditText(this);input.setSingleLine(true);input.setHint("Слово или фраза");
        AlertDialog dlg=new AlertDialog.Builder(this).setTitle("Найти в тексте").setView(input).setNegativeButton("Закрыть",null).setPositiveButton("Найти",null).setNeutralButton("Далее",null).create();
        dlg.setOnShowListener(v->{dlg.getButton(-1).setOnClickListener(x->{if(web!=null&&!input.getText().toString().isEmpty())web.findAllAsync(input.getText().toString());});
            dlg.getButton(-3).setOnClickListener(x->{if(web!=null)web.findNext(true);});});
        dlg.setOnDismissListener(v->{if(web!=null)web.clearMatches();});dlg.show();
    }
    private void outline(){if(chapters.isEmpty()){Toast.makeText(this,"В файле нет Markdown-заголовков",Toast.LENGTH_SHORT).show();return;}
        String[] titles=chapters.toArray(new String[0]);new AlertDialog.Builder(this).setTitle("Оглавление").setItems(titles,(d,i)->{if(web!=null)web.evaluateJavascript("document.getElementById('h"+i+"').scrollIntoView()",null);}).show();}
    private void settings(){
        LinearLayout form=new LinearLayout(this);form.setOrientation(LinearLayout.VERTICAL);form.setPadding(dp(20),dp(12),dp(20),dp(4));
        Switch theme=new Switch(this);theme.setText("Тёмная тема");theme.setChecked(dark);form.addView(theme);
        TextView s=new TextView(this);s.setText("Размер текста: "+size);form.addView(s);
        SeekBar scale=new SeekBar(this);scale.setMax(18);scale.setProgress(size-14);form.addView(scale);
        scale.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){public void onProgressChanged(SeekBar a,int p,boolean u){s.setText("Размер текста: "+(14+p));}public void onStartTrackingTouch(SeekBar a){}public void onStopTrackingTouch(SeekBar a){}});
        TextView ls=new TextView(this);ls.setText("Межстрочный интервал");form.addView(ls);
        SeekBar space=new SeekBar(this);space.setMax(10);space.setProgress(Math.round((leading-1.2f)*10));form.addView(space);
        Spinner fonts=new Spinner(this);fonts.setAdapter(new ArrayAdapter<String>(this,android.R.layout.simple_spinner_dropdown_item,new String[]{"Книжный (с засечками)","Georgia / книжный","Без засечек"}));fonts.setSelection(family.equals("Georgia")?1:family.equals("sans-serif")?2:0);form.addView(fonts);
        new AlertDialog.Builder(this).setTitle("Настройки чтения").setView(form).setNegativeButton("Отмена",null).setPositiveButton("Применить",(d,i)->{
            savePosition();dark=theme.isChecked();size=14+scale.getProgress();leading=1.2f+space.getProgress()/10f;family=new String[]{"serif","Georgia","sans-serif"}[fonts.getSelectedItemPosition()];
            prefs.edit().putBoolean("dark",dark).putInt("size",size).putFloat("leading",leading).putString("family",family).apply();
            if(reading&&current!=null)open(current,true);else showLibrary();
        }).show();
    }
}
