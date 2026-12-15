package ru.tarabarshchina.reader;
import java.util.*;
import java.util.regex.*;

final class Markdown {
    static String esc(String s){return s.replace("&","&amp;").replace("<","&lt;").replace(">","&gt;").replace("\"","&quot;").replace("'","&#39;");}
    // Inline markup is parsed only after escaping all input. No document HTML, scripts or external resources.
    static String inline(String s){
        String e=esc(s);
        e=e.replaceAll("!\\[([^\\]]*)\\]\\([^\\n)]*\\)","<span class=\"image\">[Изображение: $1]</span>");
        e=e.replaceAll("\\[([^\\]]+)\\]\\([^\\n)]*\\)","<span class=\"link\">$1</span>");
        e=e.replaceAll("\\*\\*\\*([^*\\n]+)\\*\\*\\*","<strong><em>$1</em></strong>");
        e=e.replaceAll("\\*\\*([^*\\n]+)\\*\\*","<strong>$1</strong>");
        e=e.replaceAll("(?<!\\*)\\*([^*\\n]+)\\*(?!\\*)","<em>$1</em>");
        e=e.replaceAll("(?<![\\p{L}\\p{N}])__([^_\\n]+)__(?![\\p{L}\\p{N}])","<strong>$1</strong>");
        e=e.replaceAll("(?<![\\p{L}\\p{N}_])_([^_\\n]+)_(?![\\p{L}\\p{N}_])","<em>$1</em>");
        e=e.replaceAll("~~([^~\\n]+)~~","<del>$1</del>");
        e=e.replaceAll("\u0060([^\u0060\\n]+)\u0060","<code>$1</code>");
        return e;
    }
    static void flush(StringBuilder h,StringBuilder p){if(p.length()>0){h.append("<p>").append(p).append("</p>");p.setLength(0);}}
    static String render(String src,List<String> heads){
        StringBuilder h=new StringBuilder(),p=new StringBuilder();boolean fenced=false;
        String list="";Pattern heading=Pattern.compile("^(#{1,6})\\s+(.+?)\\s*#*\\s*$");
        Pattern bullet=Pattern.compile("^\\s{0,3}([-+*]|\\d+[.)])\\s+(.*)$");
        for(String line:src.replace("\r\n","\n").replace('\r','\n').split("\n",-1)){
            String t=line.trim();
            if(t.startsWith("\u0060\u0060\u0060")||t.startsWith("~~~")){flush(h,p);if(!list.isEmpty()){h.append("</").append(list).append(">");list="";}h.append(fenced?"</code></pre>":"<pre><code>");fenced=!fenced;continue;}
            if(fenced){h.append(esc(line)).append("\n");continue;}
            Matcher b=bullet.matcher(line);
            if(b.matches()&&!t.matches("[-*_]{3,}")){flush(h,p);String next=Character.isDigit(b.group(1).charAt(0))?"ol":"ul";if(!list.equals(next)){if(!list.isEmpty())h.append("</").append(list).append(">");h.append("<").append(next).append(">");list=next;}h.append("<li>").append(inline(b.group(2))).append("</li>");continue;}
            if(!list.isEmpty()){h.append("</").append(list).append(">");list="";}
            if(t.isEmpty()){flush(h,p);continue;}
            Matcher m=heading.matcher(line);
            if(m.matches()){flush(h,p);int level=m.group(1).length(),idx=heads.size();heads.add(m.group(2));h.append("<h").append(level).append(" id=\"h").append(idx).append("\">").append(inline(m.group(2))).append("</h").append(level).append(">");continue;}
            if(t.matches("([-*_])(?:\\s*\\1){2,}")){flush(h,p);h.append("<hr>");continue;}
            if(t.startsWith(">")){flush(h,p);h.append("<blockquote>").append(inline(t.substring(1).trim())).append("</blockquote>");continue;}
            if(p.length()>0)p.append("<br>");p.append(inline(line));
        }
        flush(h,p);if(!list.isEmpty())h.append("</").append(list).append(">");if(fenced)h.append("</code></pre>");return h.toString();
    }
    static String page(String body,String theme,int size,float leading,String family){
        boolean dark=theme.equals("dark");String bg=dark?"#181818":"#faf7f0",fg=dark?"#cfcdc5":"#29251f",heading=dark?"#e5e3dd":"#231f1a",line=dark?"#41413c":"#d6cdbf";
        String fonts=family.equals("Georgia")?"Georgia,serif":family.equals("sans-serif")?"sans-serif":"serif";
        return "<!doctype html><html lang=\"ru\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'\"><style>"
        +"html{background:"+bg+";color:"+fg+";-webkit-text-size-adjust:100%;text-size-adjust:100%}*{box-sizing:border-box}body{margin:0;padding:8px 16px 70px;font-family:"+fonts+";font-size:"+size+"px;font-weight:400;line-height:"+String.format(Locale.ROOT,"%.2f",leading)+";overflow-wrap:anywhere;word-break:normal}main{max-width:760px;margin:auto}p{margin:0 0 .76em}h1,h2,h3,h4,h5,h6{color:"+heading+";line-height:1.28;margin:1.25em 0 .72em;font-family:inherit;font-weight:700}h1{font-size:1.38em}h2{font-size:1.23em}h3{font-size:1.1em}main>:first-child{margin-top:0}em{font-style:italic}strong{font-weight:700}hr{border:0;border-top:1px solid "+line+";margin:1.3em 0}blockquote{margin:.75em 0;padding-left:.8em;border-left:2px solid "+line+"}ol,ul{padding-left:1.35em}code,pre{font-family:monospace;font-size:.8em}pre{white-space:pre-wrap;padding:.6em;border:1px solid "+line+"}.link{text-decoration:underline}.image{opacity:.7}::selection{background:#a68b55;color:#fff}</style></head><body><main>"+body+"</main></body></html>";
    }
}
