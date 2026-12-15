package ru.tarabarshchina.reader;
import java.util.*;
public class MarkdownTest {
 public static void main(String[] args){
  List<String> h=new ArrayList<>();
  String r=Markdown.render("# Глава 41\n\n*Женат?* **Нет.**\n\n— Привет.\n\n<script>alert(1)</script>\n\n---\n\n- пункт",h);
  check(h.size()==1&&h.get(0).equals("Глава 41"));
  check(r.contains("<em>Женат?</em>")&&r.contains("<strong>Нет.</strong>"));
  check(r.contains("— Привет.")&&r.contains("&lt;script&gt;"));
  check(!r.contains("<script>")&&r.contains("<hr>")&&r.contains("<li>пункт</li>"));
  StringBuilder longText=new StringBuilder();for(int i=0;i<20000;i++)longText.append("Абзац ").append(i).append("\n\n");
  String longHtml=Markdown.render(longText.toString(),new ArrayList<>());
  check(longHtml.contains("Абзац 19999")&&longHtml.startsWith("<p>Абзац 0"));
  check(Markdown.page(r,"dark",20,1.53f,"serif").contains("font-family:serif"));
  System.out.println("PASS: Markdown headings, Cyrillic, italic, bold, separators, escaping and 20,000 paragraphs");
 }
 static void check(boolean b){if(!b)throw new AssertionError();}
}
